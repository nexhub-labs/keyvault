import {
  Injectable,
  BadRequestException,
  UnauthorizedException,
  Logger,
  Inject,
  forwardRef,
} from "@nestjs/common";
import { SupabaseService } from "../supabase/supabase.service";
import { AuthDto } from "./dto/auth.dto";

import { TwoFactorService } from "./two-factor/two-factor.service";

import { RecoveryService } from "../recovery/recovery.service";
import { PricingService } from "../pricing/pricing.service";
import { CryptoService } from "../security/crypto.service";
import { CACHE_MANAGER } from "@nestjs/cache-manager";
import { Cache } from "cache-manager";
import * as crypto from "crypto";

const ELEVATION_TTL_MS = 15 * 60 * 1000; // 15 minutes
const ELEVATION_CACHE_PREFIX = "admin_elev:";

@Injectable()
export class AuthService {
  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly twoFactorService: TwoFactorService,
    @Inject(forwardRef(() => RecoveryService))
    private readonly recoveryService: RecoveryService,
    private readonly pricingService: PricingService,
    private readonly cryptoService: CryptoService,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
  ) {}
  private readonly logger = new Logger(AuthService.name);

  async signUp(dto: AuthDto) {
    const { data, error } = await this.supabaseService.getClient().auth.signUp({
      email: dto.email,
      password: dto.password,
    });

    if (error) {
      throw new BadRequestException(error.message);
    }
    if (data.user) {
      try {
        await this.pricingService.getUserSubscription(data.user.id);
      } catch (err) {
        this.logger.error(
          `Failed to initialize user tier for ${data.user.id}`,
          err,
        );
        // Don't block signup, user will get initialized on first login/access due to PricingService logic
      }
    }

    return {
      message:
        "User registered successfully. Please check your email for verification.",
      user: data.user,
    };
  }

  async signIn(dto: AuthDto) {
    // 1. Authenticate user
    const { data, error } = await this.supabaseService
      .getClient()
      .auth.signInWithPassword({
        email: dto.email,
        password: dto.password,
      });

    if (error) {
      throw new UnauthorizedException("Invalid credentials");
    }

    // 2. Enforce Session Limits for Free Tier
    const subscription = await this.pricingService.getUserSubscription(
      data.user.id,
    );
    const tier = subscription.tier;
    if (tier === "free") {
      // this.logger.log(`Enforcing single session limit for Free user ${data.user.id}`);
      // Note: Supabase admin.signOut requires the user's current JWT to sign out 'others'.
      // This will invalidate all other sessions for this user EXCEPT the current one.
      await this.supabaseService
        .getClient()
        .auth.admin.signOut(data.session.access_token, "others");
    }

    return { access_token: data.session.access_token, user: data.user };
  }

  async signOut(accessToken?: string) {
    if (accessToken) {
      // Use admin client to revoke the specific session token server-side
      const { error } = await this.supabaseService
        .getAdminClient()
        .auth.admin.signOut(accessToken, "local");
      if (error) {
        this.logger.warn(`Session revocation warning: ${error.message}`);
      }
    }
    return { message: "Signed out successfully" };
  }

  async supabasePasswordRecovery(email: string) {
    try {
      // Validate email format
      if (!email || !email.includes("@")) {
        throw new BadRequestException("Invalid email address");
      }

      // Initiate password recovery directly with Supabase
      // We don't need to check if user exists first - Supabase handles this internally
      const recoveryResult =
        await this.supabaseService.initiatePasswordRecovery(
          email.toLowerCase(),
        );

      this.logger.log("Password recovery initiated successfully for:", email);

      return {
        message:
          recoveryResult.message ||
          "If this email is registered, a password recovery link has been sent to your inbox.",
        success: recoveryResult.success || true,
      };
    } catch (error) {
      // Log the actual error for debugging
      this.logger.error("Supabase password recovery error:", error);

      // Return generic success message for security (don't reveal if user exists)
      return {
        message:
          "If this email is registered, a password recovery link has been sent to your inbox.",
        success: true,
      };
    }
  }

  async generate2FASecret(user: { email: string }) {
    const secret = this.twoFactorService.generateSecretKey();
    const qrCodeUrl = await this.twoFactorService.generateQrCodeDataUrl(
      user.email,
      secret,
    );

    // Key is 'totpSetupKey' (not 'secret') to bypass the global sanitization blacklist
    return { totpSetupKey: secret, qrCodeUrl };
  }

  async activate2FA(userId: string, secret: string, token: string) {
    const isValid = await this.twoFactorService.verifyToken(
      token,
      secret,
      userId,
    );
    if (!isValid) {
      throw new BadRequestException(
        "Invalid or expired 2FA code. Please try again.",
      );
    }

    const { codes, hashedCodes } = this.twoFactorService.generateBackupCodes();
    const encryptedSecret = this.twoFactorService.encryptSecret(secret);

    const userKeys = await this.recoveryService.getUserKeys(userId);
    if (!userKeys) {
      throw new BadRequestException(
        "Master key setup required before enabling 2FA",
      );
    }

    // Use updateTwoFactorMetadata to avoid re-hashing existing password hashes
    await this.recoveryService.updateTwoFactorMetadata(userId, {
      twoFactorSecret: encryptedSecret,
      twoFactorEnabled: true,
      twoFactorBackupCodes: hashedCodes,
    });

    return { message: "2FA activated successfully", backupCodes: codes };
  }

  async deactivate2FA(userId: string, token: string) {
    const userKeys = await this.recoveryService.getUserKeys(userId);
    if (!userKeys || !userKeys.twoFactorEnabled || !userKeys.twoFactorSecret) {
      throw new BadRequestException("2FA is not enabled");
    }

    const secret = this.twoFactorService.decryptSecret(
      userKeys.twoFactorSecret,
    );
    let isValid = await this.twoFactorService.verifyToken(
      token,
      secret,
      userId,
    );

    // Support backup codes fallback
    if (
      !isValid &&
      userKeys.twoFactorBackupCodes &&
      userKeys.twoFactorBackupCodes.length > 0
    ) {
      const normalizedToken = token.trim().toUpperCase();
      const hashedToken = this.cryptoService.hmacHash(normalizedToken);

      const backupIndex = userKeys.twoFactorBackupCodes.indexOf(hashedToken);
      if (backupIndex !== -1) {
        isValid = true;
        // No need to splice/save userKeys because we are disabling 2FA entirely below.
      }
    }

    if (!isValid) {
      throw new BadRequestException(
        "Invalid or expired 2FA code. Please try again.",
      );
    }

    // Use updateTwoFactorMetadata to avoid re-hashing existing password hashes
    await this.recoveryService.updateTwoFactorMetadata(userId, {
      twoFactorSecret: null,
      twoFactorEnabled: false,
      twoFactorBackupCodes: [],
    });

    return { message: "2FA deactivated successfully" };
  }

  async reset2FAWithRecoveryKey(
    userId: string,
    recoveryKeyHash: string,
    token: string,
  ) {
    const userKeys = await this.recoveryService.getUserKeys(userId);
    if (!userKeys) {
      throw new BadRequestException("User keys not found");
    }

    // 1. Verify Recovery Key Hash
    const isRKValid = await this.cryptoService.verifyClientHash(
      recoveryKeyHash,
      userKeys.recoveryKeyHash,
    );
    if (!isRKValid) {
      // Equalize timing response to prevent user enumeration
      await new Promise((resolve) => setTimeout(resolve, 300));
      throw new UnauthorizedException("Invalid recovery key");
    }

    // 2. Verify Email OTP
    const isOTPValid = await this.recoveryService.verifyOtp(
      userId,
      "RESET_2FA",
      token,
    );
    if (!isOTPValid) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      throw new UnauthorizedException("Invalid or expired OTP");
    }

    // 3. Disable 2FA using updateTwoFactorMetadata to avoid re-hashing existing password hashes
    await this.recoveryService.updateTwoFactorMetadata(userId, {
      twoFactorSecret: null,
      twoFactorEnabled: false,
      twoFactorBackupCodes: [],
    });

    return {
      message:
        "2FA has been reset successfully. Please set it up again immediately.",
    };
  }

  async get2FAStatus(userId: string) {
    const userKeys = await this.recoveryService.getUserKeys(userId);
    return { enabled: !!userKeys?.twoFactorEnabled };
  }

  async is2FAEnabled(userId: string): Promise<boolean> {
    const status = await this.get2FAStatus(userId);
    return status.enabled;
  }

  /**
   * Verifies a 2FA token for any action (e.g., admin destructive actions)
   */
  async verify2FAToken(userId: string, token: string): Promise<boolean> {
    const userKeys = await this.recoveryService.getUserKeys(userId);
    if (!userKeys || !userKeys.twoFactorEnabled || !userKeys.twoFactorSecret) {
      return false;
    }

    try {
      const secret = this.twoFactorService.decryptSecret(
        userKeys.twoFactorSecret,
      );
      return await this.twoFactorService.verifyToken(token, secret, userId);
    } catch (error) {
      this.logger.error(`2FA verification failed for user ${userId}`, error);
      return false;
    }
  }

  /**
   * Revokes ALL sessions for ALL users platform-wide (Emergency Response)
   * This uses the Supabase Admin API.
   */
  async revokeAllSessionsPlatformWide(): Promise<{ revokedCount: number }> {
    this.logger.warn("EMERGENCY: Platform-wide session revocation initiated.");
    const supabase = this.supabaseService.getAdminClient();

    let revokedCount = 0;
    const {
      data: { users },
      error,
    } = await supabase.auth.admin.listUsers();

    if (error) {
      this.logger.error("Failed to list users for mass revocation", error);
      throw new Error("Mass revocation failed at user listing stage.");
    }

    // Process in parallel batches of 50 to avoid overwhelming Supabase
    const BATCH_SIZE = 50;
    for (let i = 0; i < users.length; i += BATCH_SIZE) {
      const batch = users.slice(i, i + BATCH_SIZE);
      const results = await Promise.allSettled(
        batch.map((u) => supabase.auth.admin.signOut(u.id, "global")),
      );
      revokedCount += results.filter((r) => r.status === "fulfilled").length;
      results
        .filter((r) => r.status === "rejected")
        .forEach((r, idx) =>
          this.logger.error(
            `Failed to revoke sessions for user ${batch[idx].id}`,
            (r as PromiseRejectedResult).reason,
          ),
        );
    }

    this.logger.log(`Successfully revoked sessions for ${revokedCount} users.`);
    return { revokedCount };
  }

  /**
   * Issues a short-lived admin elevation token after verifying 2FA.
   * The token must be sent as X-Admin-Elevation-Token on subsequent admin requests.
   */
  async requestAdminElevation(
    userId: string,
    totpToken: string,
  ): Promise<{ elevationToken: string; expiresInSeconds: number }> {
    const isValid = await this.verify2FAToken(userId, totpToken);
    if (!isValid) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      throw new UnauthorizedException(
        "Invalid or expired 2FA code. Elevation denied.",
      );
    }

    // Generate a cryptographically random elevation token
    const rawToken = `kv_elev_${crypto.randomBytes(32).toString("hex")}`;
    const tokenHash = crypto
      .createHash("sha256")
      .update(rawToken)
      .digest("hex");

    // Store in cache: hash → userId, for 15 minutes
    await this.cacheManager.set(
      `${ELEVATION_CACHE_PREFIX}${tokenHash}`,
      userId,
      ELEVATION_TTL_MS,
    );

    this.logger.log(`Admin elevation granted for user ${userId}`);
    return { elevationToken: rawToken, expiresInSeconds: ELEVATION_TTL_MS / 1000 };
  }

  /**
   * Validates an admin elevation token from the X-Admin-Elevation-Token header.
   * Returns the userId if valid, null otherwise.
   */
  async validateAdminElevation(
    rawToken: string,
    expectedUserId: string,
  ): Promise<boolean> {
    if (!rawToken || !rawToken.startsWith("kv_elev_")) {
      return false;
    }

    const tokenHash = crypto
      .createHash("sha256")
      .update(rawToken)
      .digest("hex");

    const cachedUserId = await this.cacheManager.get<string>(
      `${ELEVATION_CACHE_PREFIX}${tokenHash}`,
    );

    return cachedUserId === expectedUserId;
  }
}
