// src/recovery/recovery.controller.ts
import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
  HttpException,
  HttpStatus,
  Logger,
  UseInterceptors,
  Inject,
  forwardRef,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { RecoveryService } from "./recovery.service";
import { EmailService } from "../email/email.service";
import {
  SupabaseAuthGuard,
  RequestWithUser,
} from "../security/supabase-auth.guard";
import { Public } from "../decorator/public.decorator";
import { ConfigService } from "@nestjs/config";
import { TwoFactorService } from "../auth/two-factor/two-factor.service";
import { AuthService } from "../auth/auth.service";
import { SecurityAudit } from "../audit/security-audit.decorator";
import { AuditInterceptor } from "../audit/audit.interceptor";
import { CryptoService } from "../security/crypto.service";
import { TimingSafeAuthService } from "../security/timing-safe-auth.service";
import * as crypto from "crypto";

@Controller("auth")
@UseGuards(SupabaseAuthGuard)
@UseInterceptors(AuditInterceptor)
export class RecoveryController {
  private readonly logger = new Logger(RecoveryController.name);

  constructor(
    private readonly recoveryService: RecoveryService,
    private readonly emailService: EmailService,
    private readonly configService: ConfigService,
    private readonly twoFactorService: TwoFactorService,
    private readonly cryptoService: CryptoService,
    private readonly timingSafeAuthService: TimingSafeAuthService,
    @Inject(forwardRef(() => AuthService))
    private readonly authService: AuthService,
  ) {}

  // ─────────────────────────────────────────────────────────────
  // MASTER PASSWORD SETUP
  // ─────────────────────────────────────────────────────────────

  @Post("setup-master")
  @Throttle({ default: { limit: 2, ttl: 60000 } })
  @SecurityAudit({
    action: "MASTER_KEY_SETUP",
    resourceType: "Account",
    severity: "CRITICAL",
  })
  async setupMasterKey(
    @Req() req: RequestWithUser,
    @Body()
    body: {
      recoveryKeyHash: string;
      masterPasswordHash: string;
      masterPasswordSalt: string;
      vaultSalt: string;
      wrappedMasterSeed: string;
      wrappedMasterSeedIv: string;
    },
  ) {
    const { user } = req;

    await this.recoveryService.setupMasterKey({
      userId: user.id,
      email: user.email,
      ...body,
    });

    return { message: "Master key setup complete" };
  }

  // ─────────────────────────────────────────────────────────────
  // TRUSTED CONTACTS SETUP
  // ─────────────────────────────────────────────────────────────

  @Post("setup-contacts")
  @Throttle({ default: { limit: 2, ttl: 60000 } })
  @SecurityAudit({
    action: "TRUSTED_CONTACTS_SETUP",
    resourceType: "Recovery",
    severity: "WARN",
  })
  async setupTrustedContacts(
    @Req() req: RequestWithUser,
    @Body()
    body: {
      contacts: { email: string; keyShard: string; shardIndex: number }[];
    },
  ) {
    const { user } = req;

    await this.recoveryService.setupTrustedContacts(
      user.id,
      body.contacts.map((contact) => ({
        contactEmail: contact.email,
        keyShard: contact.keyShard,
        shardIndex: contact.shardIndex,
      })),
    );

    return { message: "Trusted contacts configured" };
  }

  // ─────────────────────────────────────────────────────────────
  // RECOVERY VIA RECOVERY KEY + EMAIL OTP
  // ─────────────────────────────────────────────────────────────

  @Get("auth-salt")
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async getAuthSalt(@Query("email") email: string) {
    if (!email) {
      throw new HttpException("Email is required", HttpStatus.BAD_REQUEST);
    }

    // Equalize timing response to prevent user enumeration
    await this.timingSafeAuthService.dummyVerify();

    // Return a deterministic, indistinguishable fake salt based on the email
    // Real users and non-existent users receive the same structure and time cost
    return {
      authSalt: this.timingSafeAuthService.deriveFakeSalt(email),
    };
  }

  @Post("recover/otp")
  @Public()
  @Throttle({ default: { limit: 3, ttl: 60000 } }) // 3 attempts per minute for OTP requests
  async requestRecoveryOtp(
    @Body() body: { email: string; recoveryKeyHash: string },
  ) {
    if (!body.email || !body.recoveryKeyHash) {
      throw new HttpException(
        "Email and recovery key hash are required",
        HttpStatus.BAD_REQUEST,
      );
    }

    // Find user by email
    const userKeys = await this.recoveryService["userKeysModel"].findOne({
      email: body.email.toLowerCase(),
    });

    // Use generic message to prevent user enumeration
    const genericMessage =
      "If the credentials are valid, an OTP has been sent to the registered email";

    if (!userKeys || !userKeys.email) {
      await this.timingSafeAuthService.dummyVerify();
      return { message: genericMessage };
    }

    // Verify the client's hashed recovery key securely
    const isValid = await this.cryptoService.verifyClientHash(
      body.recoveryKeyHash,
      userKeys.recoveryKeyHash,
    );

    if (!isValid) {
      return { message: genericMessage };
    }

    // Generate and send OTP
    const otp = await this.recoveryService.generateOtp(
      userKeys.userId,
      "recovery",
    );
    await this.emailService.sendOtpEmail(userKeys.email, otp);

    return { message: genericMessage };
  }

  @Post("recover/verify-otp")
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } }) // Limit OTP verification attempts
  async verifyRecoveryOtp(
    @Body() body: { email: string; recoveryKeyHash: string; otp: string },
  ) {
    if (!body.email || !body.recoveryKeyHash || !body.otp) {
      throw new HttpException(
        "Email, recovery key hash, and OTP are required",
        HttpStatus.BAD_REQUEST,
      );
    }

    const userKeys = await this.recoveryService["userKeysModel"].findOne({
      email: body.email.toLowerCase(),
    });

    if (!userKeys) {
      await this.timingSafeAuthService.dummyVerify();
      throw new HttpException(
        "Invalid recovery key or OTP",
        HttpStatus.UNAUTHORIZED,
      );
    }

    const isValidKey = await this.cryptoService.verifyClientHash(
      body.recoveryKeyHash,
      userKeys.recoveryKeyHash,
    );
    if (!isValidKey) {
      throw new HttpException(
        "Invalid recovery key or OTP",
        HttpStatus.UNAUTHORIZED,
      );
    }

    const isValidOtp = await this.recoveryService.verifyOtp(
      userKeys.userId,
      "recovery",
      body.otp,
    );

    if (!isValidOtp) {
      throw new HttpException(
        "Invalid or expired OTP",
        HttpStatus.UNAUTHORIZED,
      );
    }

    // Return vault salt for client-side key derivation
    return {
      vaultSalt: userKeys.vaultSalt,
      masterPasswordSalt: userKeys.masterPasswordSalt,
    };
  }

  // ─────────────────────────────────────────────────────────────
  // RECOVERY VIA TRUSTED CONTACTS
  // ─────────────────────────────────────────────────────────────

  @Post("recover/request")
  @Throttle({ default: { limit: 3, ttl: 3600000 } }) // 3 per hour max spam
  async requestTrustedContactRecovery(@Req() req: RequestWithUser) {
    const { user } = req;

    // Create recovery request
    const request = await this.recoveryService.createRecoveryRequest(user.id);

    // Get trusted contacts
    const contacts = await this.recoveryService.getTrustedContacts(user.id);

    if (contacts.length !== 3) {
      throw new HttpException(
        "Trusted contacts not configured",
        HttpStatus.BAD_REQUEST,
      );
    }

    // Send magic links to all contacts
    const isProd = this.configService.get("NODE_ENV") === "production";
    const baseUrl = isProd
      ? this.configService.get("KEYVAULT_WEB_PROD_URL")
      : this.configService.get("KEYVAULT_WEB_DEV_URL") ||
        "http://localhost:6252";

    for (const contact of contacts) {
      const token = await this.recoveryService.generateMagicLinkToken(
        user.id,
        contact.contactEmail,
      );
      const magicLink = `${baseUrl}/auth/recover/approve/${token}?requestId=${request.requestId}`;
      await this.emailService.sendMagicLinkEmail(
        contact.contactEmail,
        magicLink,
        user.email,
      );
    }

    return {
      message:
        "Recovery request created. Magic links sent to trusted contacts.",
      requestId: request.requestId,
    };
  }

  @Get("recover/approve/:token")
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } }) // Limit token brute-forcing
  async approveTrustedContactRecovery(
    @Param("token") token: string,
    @Query("requestId") requestId: string,
  ) {
    if (!requestId) {
      throw new HttpException("Request ID is required", HttpStatus.BAD_REQUEST);
    }

    // Validate magic link
    const contactInfo =
      await this.recoveryService.validateMagicLinkToken(token);

    if (!contactInfo) {
      throw new HttpException(
        "Invalid or expired magic link",
        HttpStatus.UNAUTHORIZED,
      );
    }

    // Get the specific active recovery request for this user and requestId
    const request = await this.recoveryService["recoveryRequestModel"].findOne({
      userId: contactInfo.userId,
      requestId: requestId,
      status: "pending",
    });

    if (!request) {
      throw new HttpException(
        "No active recovery request relates to this link",
        HttpStatus.NOT_FOUND,
      );
    }

    // Approve the shard
    await this.recoveryService.approveShardForRequest(
      request.requestId,
      contactInfo.shardIndex,
    );

    return {
      message: "Thank you! Your approval has been recorded.",
      approved: true,
    };
  }

  @Post("verify-master")
  @Throttle({ default: { limit: 5, ttl: 60000 } }) // Tightened vault unlock attempts (Gap #20)
  async verifyMasterPassword(
    @Req() req: RequestWithUser,
    @Body() body: { masterPasswordHash: string; totpToken?: string },
  ) {
    const { user } = req;
    const isValid = await this.recoveryService.verifyMasterPassword(
      user.id,
      body.masterPasswordHash,
    );

    if (!isValid) {
      this.logger.error(`Invalid master password for user ${user.id}`);
      throw new HttpException(
        "Invalid master password",
        HttpStatus.UNAUTHORIZED,
      );
    }

    const userKeys = await this.recoveryService.getUserKeys(user.id);

    if (!userKeys) {
      throw new HttpException("User keys not found", HttpStatus.NOT_FOUND);
    }

    // 2FA Enforcement
    if (userKeys?.twoFactorEnabled && userKeys.twoFactorSecret) {
      if (!body.totpToken) {
        // Signal to frontend that 2FA is required
        throw new HttpException(
          {
            status: HttpStatus.FORBIDDEN,
            error: "TwoFactorRequired",
            message: "2FA token required to unlock vault",
          },
          HttpStatus.FORBIDDEN,
        );
      }

      let { valid, newSecretBlob } =
        await this.twoFactorService.verifyAndMigrate(
          body.totpToken,
          userKeys.twoFactorSecret,
          user.id,
        );

      // Support backup codes fallback
      if (
        !valid &&
        userKeys.twoFactorBackupCodes &&
        userKeys.twoFactorBackupCodes.length > 0
      ) {
        const normalizedToken = body.totpToken.trim().toUpperCase();
        const hashedToken = crypto
          .createHash("sha256")
          .update(normalizedToken)
          .digest("hex");

        const backupIndex = userKeys.twoFactorBackupCodes.indexOf(hashedToken);
        if (backupIndex !== -1) {
          valid = true;
          // Consume the used backup code
          userKeys.twoFactorBackupCodes.splice(backupIndex, 1);
          await userKeys.save();
        }
      }

      if (!valid) {
        throw new HttpException(
          "Invalid or expired 2FA code. Please try again.",
          HttpStatus.UNAUTHORIZED,
        );
      }

      // Lazy Migration: If the secret was re-encrypted with a newer key, save it
      if (newSecretBlob) {
        userKeys.twoFactorSecret = newSecretBlob;
        await userKeys.save();
      }
    }

    return {
      valid: true,
      wrappedMasterSeed: userKeys.wrappedMasterSeed,
      wrappedMasterSeedIv: userKeys.wrappedMasterSeedIv,
      vaultSalt: userKeys.vaultSalt,
      masterPasswordSalt: userKeys.masterPasswordSalt,
    };
  }

  @Get("vault-salt")
  async getVaultSalt(@Req() req: RequestWithUser) {
    const { user } = req;

    const vaultSalt = await this.recoveryService.getVaultSalt(user.id);

    if (!vaultSalt) {
      throw new HttpException("Vault salt not found", HttpStatus.NOT_FOUND);
    }

    return { vaultSalt };
  }

  @Get("master-status")
  async getMasterPasswordStatus(@Req() req: RequestWithUser) {
    const { user } = req;

    const userKeys = await this.recoveryService.getUserKeys(user.id);

    return {
      hasMasterSetup: !!userKeys,
      masterPasswordSalt: userKeys?.masterPasswordSalt,
      hasPasskeys: (userKeys?.passkeys?.length || 0) > 0,
      twoFactorEnabled: !!userKeys?.twoFactorEnabled,
    };
  }

  @Post("asymmetric-keys")
  async updateAsymmetricKeys(
    @Req() req: RequestWithUser,
    @Body()
    body: {
      publicKey: string;
      encryptedPrivateKey: string;
      privateKeyIv: string;
    },
  ) {
    const { user } = req;
    await this.recoveryService.updateAsymmetricKeys(user.id, body);
    return { message: "Asymmetric keys updated" };
  }

  @Get("asymmetric-keys")
  async getAsymmetricKeys(@Req() req: RequestWithUser) {
    const { user } = req;
    const keys = await this.recoveryService.getAsymmetricKeys(user.id);
    if (!keys) {
      throw new HttpException(
        "Asymmetric keys not found",
        HttpStatus.NOT_FOUND,
      );
    }
    return keys;
  }

  @Get("contacts")
  async getTrustedContacts(@Req() req: RequestWithUser) {
    const { user } = req;

    const contacts = await this.recoveryService.getTrustedContacts(user.id);

    return {
      contacts: contacts.map((c) => ({
        email: c.contactEmail,
        shardIndex: c.shardIndex,
        status: c.status,
      })),
    };
  }

  @Get("recover/status")
  async checkRecoveryStatus(@Req() req: RequestWithUser) {
    const { user } = req;

    const request = await this.recoveryService["recoveryRequestModel"]
      .findOne({
        userId: user.id,
        status: { $in: ["pending", "complete"] },
      })
      .sort({ createdAt: -1 });

    if (!request) {
      return { status: "no_request" };
    }

    if (request.status === "complete") {
      // Gather approved shards
      const contacts = await this.recoveryService.getTrustedContacts(user.id);
      const approvedContacts = contacts.filter((c) =>
        request.approvedShards.includes(c.shardIndex),
      );

      const shards = approvedContacts.map((c) => c.keyShard);
      const userKeys = await this.recoveryService.getUserKeys(user.id);

      if (!userKeys) {
        throw new HttpException("User keys not found", HttpStatus.NOT_FOUND);
      }

      return {
        status: "complete",
        shards, // Return shards for client-side reconstruction
        vaultSalt: userKeys.vaultSalt,
      };
    }

    return {
      status: "pending",
      approvedCount: request.approvedShards.length,
      requiredCount: 2,
    };
  }

  @Post("recover/initiate-2fa-reset")
  @Throttle({ default: { limit: 3, ttl: 3600000 } }) // Limit to 3 requests per hour
  async initiateResetTwoFactorOTP(@Req() req: RequestWithUser) {
    const { user } = req;
    const code = await this.recoveryService.generateOtp(user.id, "RESET_2FA");
    await this.emailService.sendTwoFactorResetOtp(user.email, code);
    return { message: "A 2FA reset code has been sent to your email." };
  }

  @Post("recover/reset-2fa")
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  async finalizeResetTwoFactor(
    @Req() req: RequestWithUser,
    @Body() body: { recoveryKeyHash: string; token: string },
  ) {
    const { user } = req;
    return this.authService.reset2FAWithRecoveryKey(
      user.id,
      body.recoveryKeyHash,
      body.token,
    );
  }
}
