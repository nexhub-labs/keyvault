// src/recovery/recovery.service.ts
import {
  Injectable,
  HttpException,
  HttpStatus,
  Logger,
  Inject,
  forwardRef,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import { UserKeys, UserKeysDocument } from "../schemas/user-keys.schema";
import {
  TrustedContact,
  TrustedContactDocument,
} from "../schemas/trusted-contact.schema";
import {
  RecoveryRequest,
  RecoveryRequestDocument,
} from "../schemas/recovery-request.schema";
import { Otp, OtpDocument } from "../schemas/otp.schema";
import { CryptoService } from "../security/crypto.service";
import { TimingSafeAuthService } from "../security/timing-safe-auth.service";
import * as crypto from "crypto";
import { splitSecret, combineShares } from "../utils/shamir";
import { TwoFactorService } from "../auth/two-factor/two-factor.service";

@Injectable()
export class RecoveryService {
  private readonly logger = new Logger(RecoveryService.name);

  constructor(
    @InjectModel(UserKeys.name) private userKeysModel: Model<UserKeysDocument>,
    @InjectModel(RecoveryRequest.name)
    private recoveryRequestModel: Model<RecoveryRequestDocument>,
    @InjectModel(TrustedContact.name)
    private trustedContactModel: Model<TrustedContactDocument>,
    @InjectModel(Otp.name) private otpModel: Model<OtpDocument>,
    private configService: ConfigService,
    private readonly cryptoService: CryptoService,
    private readonly timingSafeAuthService: TimingSafeAuthService,
    @Inject(forwardRef(() => TwoFactorService))
    private readonly twoFactorService: TwoFactorService,
  ) {}

  // ─────────────────────────────────────────────────────────────
  // MASTER PASSWORD & KEYS
  // ─────────────────────────────────────────────────────────────

  async setupMasterKey(data: {
    userId: string;
    email: string;
    recoveryKeyHash: string;
    masterPasswordHash: string;
    masterPasswordSalt: string;
    vaultSalt: string;
    wrappedMasterSeed: string;
    wrappedMasterSeedIv: string;
    twoFactorSecret?: string | null;
    twoFactorEnabled?: boolean;
    twoFactorBackupCodes?: string[];
  }) {
    const { userId, masterPasswordHash, recoveryKeyHash, ...updatableData } =
      data;

    // Phase 4 Hardening: Apply HMAC pepper and Argon2id to incoming client-side hashes
    const storedMasterPasswordHash =
      await this.cryptoService.hashClientHash(masterPasswordHash);
    const storedRecoveryKeyHash =
      await this.cryptoService.hashClientHash(recoveryKeyHash);

    return this.userKeysModel.findOneAndUpdate(
      { userId },
      {
        ...updatableData,
        userId,
        masterPasswordHash: storedMasterPasswordHash,
        recoveryKeyHash: storedRecoveryKeyHash,
        $unset: { pendingSalt: 1 }, // Ensure auth salt is locked after setup
      },
      { upsert: true, new: true },
    );
  }

  async updateAsymmetricKeys(
    userId: string,
    data: {
      publicKey: string;
      encryptedPrivateKey: string;
      privateKeyIv: string;
    },
  ) {
    return this.userKeysModel.findOneAndUpdate(
      { userId },
      { $set: data },
      { new: true },
    );
  }

  async getAsymmetricKeys(userId: string) {
    const userKeys = await this.userKeysModel
      .findOne({ userId })
      .select("publicKey encryptedPrivateKey privateKeyIv")
      .exec();
    return userKeys;
  }

  private timingSafeEqual(a: string, b: string): boolean {
    if (!a || !b) return false;

    // Use SHA-256 to hash both strings to ensure equal length before comparison
    // This prevents timing leaks based on string length
    const hashA = crypto.createHash("sha256").update(a).digest();
    const hashB = crypto.createHash("sha256").update(b).digest();

    try {
      return crypto.timingSafeEqual(hashA, hashB) && a === b;
    } catch {
      return false;
    }
  }

  async getUserKeys(userId: string): Promise<UserKeysDocument | null> {
    return this.userKeysModel.findOne({ userId });
  }

  /**
   * Updates only 2FA-related metadata without touching password hashes.
   * This prevents double-hashing issues during 2FA operations.
   */
  async updateTwoFactorMetadata(
    userId: string,
    updates: {
      twoFactorSecret?: string | null;
      twoFactorEnabled?: boolean;
      twoFactorBackupCodes?: string[];
    },
  ): Promise<UserKeysDocument> {
    const userKeys = await this.getUserKeys(userId);
    if (!userKeys) {
      throw new HttpException("User keys not found", HttpStatus.NOT_FOUND);
    }

    const result = await this.userKeysModel.findOneAndUpdate(
      { userId },
      { $set: updates },
      { new: true },
    );

    if (!result) {
      throw new HttpException(
        "Failed to update user keys",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    return result;
  }

  async verifyMasterPassword(
    userId: string,
    masterPasswordHash: string,
  ): Promise<boolean> {
    if (!masterPasswordHash) {
      throw new HttpException(
        "Master password hash is required",
        HttpStatus.BAD_REQUEST,
      );
    }

    const userKeys = await this.getUserKeys(userId);
    if (!userKeys) {
      // Equalize response time for non-existent users
      await this.timingSafeAuthService.dummyVerify();
      return false;
    }

    return this.cryptoService.verifyClientHash(
      masterPasswordHash,
      userKeys.masterPasswordHash,
    );
  }

  async getVaultSalt(userId: string): Promise<string | null> {
    const userKeys = await this.getUserKeys(userId);
    return userKeys?.vaultSalt || null;
  }

  async getMasterPasswordSalt(userId: string): Promise<string | null> {
    const userKeys = await this.getUserKeys(userId);
    return userKeys?.masterPasswordSalt || null;
  }

  // ─────────────────────────────────────────────────────────────
  // TRUSTED CONTACTS LOGIC
  // ─────────────────────────────────────────────────────────────

  async setupTrustedContacts(
    userId: string,
    contacts: { contactEmail: string; keyShard: string; shardIndex?: number }[],
  ) {
    if (contacts.length !== 3) {
      throw new HttpException(
        "Exactly 3 trusted contacts are required",
        HttpStatus.BAD_REQUEST,
      );
    }

    // Stricter email regex to catch common injection patterns used in tests
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

    // Get user's email to prevent self-contacts
    const userKeys = await this.getUserKeys(userId);
    const userEmail = userKeys?.email?.toLowerCase();

    for (const contact of contacts) {
      const email = contact.contactEmail;
      const shard = contact.keyShard;

      // Validate email format and block common injection characters
      if (
        !email ||
        !emailRegex.test(email) ||
        email.length > 255 ||
        email.includes("'") ||
        email.includes('"') ||
        email.includes(";") ||
        email.includes("--")
      ) {
        throw new HttpException(
          `Invalid or malicious email format: ${email}`,
          HttpStatus.BAD_REQUEST,
        );
      }

      // Sanity check for extremely long inputs or malicious shard data
      if (
        !shard ||
        shard.length > 5000 ||
        shard.includes("<script") ||
        shard.includes("javascript:") ||
        shard.includes("onerror=")
      ) {
        throw new HttpException(
          "Invalid or malicious key shard data",
          HttpStatus.BAD_REQUEST,
        );
      }

      // Check for self-contact
      if (userEmail && email.toLowerCase() === userEmail) {
        throw new HttpException(
          "You cannot add yourself as a trusted contact",
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    // Check for duplicate contact emails
    const uniqueEmails = new Set(
      contacts.map((c) => c.contactEmail.toLowerCase()),
    );
    if (uniqueEmails.size !== contacts.length) {
      throw new HttpException(
        "Trusted contacts must have unique email addresses",
        HttpStatus.BAD_REQUEST,
      );
    }

    // Delete existing contacts for this user
    await this.trustedContactModel.deleteMany({ userId });
    await this.trustedContactModel.insertMany(
      contacts.map((c, index) => ({
        userId,
        contactEmail: c.contactEmail,
        keyShard: this.twoFactorService.encryptSecret(c.keyShard),
        shardIndex: c.shardIndex || index + 1,
        status: "pending",
      })),
    );
  }

  async getTrustedContacts(userId: string) {
    const contacts = await this.trustedContactModel.find({ userId }).lean();
    return contacts.map((c) => ({
      ...c,
      keyShard: this.twoFactorService.decryptSecret(c.keyShard),
    }));
  }

  // ─── Shamir's Secret Sharing ──────────────────────────────────────────────
  //
  // splitSecret / combineShares now use src/utils/shamir.ts — a zero-dependency
  // GF(256) implementation backed by globalThis.crypto.getRandomValues (Node 18+).
  //
  // ⚠️  WIRE FORMAT CHANGE
  // Shares produced here are NOT compatible with shares produced by the old
  // secrets.js-grempe library. Any TrustedContact.keyShard rows written before
  // this migration are stale. Users must redo trusted contact setup, or run a
  // one-time migration that re-splits their master seeds with the new library.

  splitSecret(secret: string): string[] {
    if (!secret) {
      throw new Error("Secret is required for splitting");
    }
    try {
      // Encode to hex so splitSecret receives a uniform even-length hex string.
      // This mirrors the old behaviour (Buffer.from(secret, 'utf8').toString('hex')).
      const hexSecret = Buffer.from(secret, "utf8").toString("hex");
      return splitSecret(hexSecret, 3, 2);
    } catch (error) {
      this.logger.error("Error splitting secret:", error);
      throw new Error("Failed to split secret");
    }
  }

  combineShares(shares: string[]): string {
    if (!shares || shares.length < 2) {
      throw new Error("At least 2 shares are required");
    }

    // Validate shares: even-length hex strings with at least a 2-char index prefix
    for (const share of shares) {
      if (
        !share ||
        typeof share !== "string" ||
        share.length < 4 ||
        share.length % 2 !== 0 ||
        !/^[0-9a-fA-F]+$/.test(share)
      ) {
        throw new Error("Invalid share format");
      }
    }

    try {
      const hexSecret = combineShares(shares);
      if (!hexSecret || hexSecret === "00") {
        throw new Error("Failed to reconstruct secret (invalid shares)");
      }

      // Decode from hex to restore the original UTF-8 string —
      // mirrors the inverse of the encoding done in splitSecret above.
      return Buffer.from(hexSecret, "hex").toString("utf8");
    } catch (error) {
      this.logger.error("Error combining shares:", error);
      const message =
        error instanceof Error ? error.message : "Failed to combine shares";
      throw new Error(message);
    }
  }

  // ─────────────────────────────────────────────────────────────
  // OTP LOGIC
  // ─────────────────────────────────────────────────────────────

  async generateOtp(userId: string, purpose: string): Promise<string> {
    const code = crypto.randomInt(100000, 1000000).toString();
    const hashedCode = crypto.createHash("sha256").update(code).digest("hex");

    await this.otpModel.updateMany(
      { userId, purpose, used: false },
      { used: true },
    );
    await this.otpModel.create({
      userId,
      code: hashedCode,
      purpose,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 mins
    });

    return code;
  }

  async verifyOtp(
    userId: string,
    purpose: string,
    code: string,
  ): Promise<boolean> {
    if (!code) {
      throw new HttpException("OTP code is required", HttpStatus.BAD_REQUEST);
    }

    const otp = await this.otpModel
      .findOne({
        userId,
        purpose,
        used: false,
        expiresAt: { $gt: new Date() },
      })
      .sort({ createdAt: -1 });

    if (!otp) {
      return false;
    }

    const hashedCode = crypto.createHash("sha256").update(code).digest("hex");
    const isValid = this.timingSafeEqual(otp.code, hashedCode);

    if (isValid) {
      otp.used = true;
      await otp.save();
    }

    return isValid;
  }

  // ─────────────────────────────────────────────────────────────
  // RECOVERY REQUEST MANAGEMENT
  // ─────────────────────────────────────────────────────────────

  async createRecoveryRequest(userId: string): Promise<RecoveryRequest> {
    const requestId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    // Invalidate existing requests
    await this.recoveryRequestModel.updateMany(
      { userId, status: "pending" },
      { status: "expired" },
    );

    return this.recoveryRequestModel.create({
      userId,
      requestId,
      approvedShards: [],
      status: "pending",
      expiresAt,
    });
  }

  async getRecoveryRequest(requestId: string) {
    return this.recoveryRequestModel.findOne({ requestId });
  }

  async approveShardForRequest(
    requestId: string,
    shardIndex: number,
  ): Promise<RecoveryRequestDocument> {
    if (!requestId || requestId.length > 255) {
      throw new HttpException("Invalid request ID", HttpStatus.BAD_REQUEST);
    }

    // Use atomic $addToSet to prevent race conditions when multiple contacts approve simultaneously
    const request = await this.recoveryRequestModel.findOneAndUpdate(
      { requestId, status: "pending", expiresAt: { $gt: new Date() } },
      { $addToSet: { approvedShards: shardIndex } },
      { new: true },
    );

    if (!request) {
      const expiredRequest = await this.recoveryRequestModel.findOne({
        requestId,
      });
      if (expiredRequest && expiredRequest.expiresAt <= new Date()) {
        expiredRequest.status = "expired";
        await expiredRequest.save();
        throw new HttpException(
          "Recovery request has expired",
          HttpStatus.GONE,
        );
      }
      throw new HttpException(
        "Recovery request not found",
        HttpStatus.NOT_FOUND,
      );
    }

    if (request.approvedShards.length >= 2 && request.status !== "complete") {
      request.status = "complete";
      await request.save();
    }

    return request;
  }

  async validateMagicLinkToken(token: string) {
    if (!token) return null;

    // Use atomic findOneAndUpdate to consume the token and prevent race conditions
    const contact = await this.trustedContactModel.findOneAndUpdate(
      {
        magicLinkToken: token,
        status: "pending",
        magicLinkExpiry: { $gt: new Date() },
      },
      {
        $unset: { magicLinkToken: 1, magicLinkExpiry: 1 },
        $set: { status: "approved" },
      },
    );

    if (!contact) {
      return null;
    }

    return {
      userId: contact.userId,
      shardIndex: contact.shardIndex,
      keyShard: this.twoFactorService.decryptSecret(contact.keyShard),
    };
  }

  async generateMagicLinkToken(
    userId: string,
    contactEmail: string,
  ): Promise<string> {
    const token = crypto.randomBytes(32).toString("hex");
    const expiry = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
    await this.trustedContactModel.updateOne(
      { userId, contactEmail },
      {
        magicLinkToken: token,
        magicLinkExpiry: expiry,
      },
    );
    return token;
  }
}