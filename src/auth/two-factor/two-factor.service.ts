import { Injectable, Logger, Inject } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { generateSecret, verify, generateURI } from "otplib";
import * as QRCode from "qrcode";
import * as crypto from "crypto";
import { CACHE_MANAGER } from "@nestjs/cache-manager";
import { Cache } from "cache-manager";

// CRITICAL (2026 Security):
// 1. Secrets must NEVER be logged.
// 2. QR Codes are generated dynamically and served over HTTPS only.
// 3. OTP window is strictly 30s as per RFC 6238 standard.
// 4. Rate-limiting is enforced at the controller level.
// 5. Token replay protection prevents reuse of valid tokens.

@Injectable()
export class TwoFactorService {
  private readonly logger = new Logger(TwoFactorService.name);
  private readonly encryptionKey!: Buffer;
  private readonly legacyKeys: Buffer[] = [];

  constructor(
    private readonly configService: ConfigService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
  ) {
    const key = this.configService.getOrThrow<string>(
      "TWO_FACTOR_ENCRYPTION_KEY",
    );
    try {
      this.encryptionKey = Buffer.from(key, "hex");
      if (this.encryptionKey.length !== 32) {
        throw new Error(
          "TWO_FACTOR_ENCRYPTION_KEY must be exactly 32 bytes (64 hex characters)",
        );
      }
    } catch (e) {
      const msg =
        e instanceof Error ? e.message : "Invalid TWO_FACTOR_ENCRYPTION_KEY";
      this.logger.error(msg);
      throw new Error(`Failed to parse primary 2FA key: ${msg}`);
    }

    const legacyKeysStr = this.configService.get<string>(
      "LEGACY_TWO_FACTOR_KEYS",
    );
    if (legacyKeysStr) {
      legacyKeysStr.split(",").forEach((k) => {
        try {
          const buf = Buffer.from(k.trim(), "hex");
          if (buf.length === 32) this.legacyKeys.push(buf);
        } catch (e) {
          this.logger.warn("Failed to parse a legacy 2FA key");
        }
      });
    }
  }

  /**
   * Generates a new TOTP secret
   */
  generateSecretKey(): string {
    return generateSecret();
  }

  /**
   * Generates a QR code data URL for the setup phase
   */
  async generateQrCodeDataUrl(email: string, secret: string): Promise<string> {
    const otpauth = generateURI({
      secret,
      issuer: "Keyvault",
      label: email,
    });
    return QRCode.toDataURL(otpauth);
  }

  /**
   * Verifies a 6-digit TOTP token with replay protection
   * @param token - The 6-digit TOTP token
   * @param secret - The user's decrypted TOTP secret
   * @param userId - The user's ID for replay tracking
   */
  async verifyToken(
    token: string,
    secret: string,
    userId?: string,
  ): Promise<boolean> {
    try {
      // Enforce strict 6-digit numeric format
      if (!/^\d{6}$/.test(token)) {
        this.logger.warn(
          `Invalid TOTP format attempt${userId ? ` for user ${userId}` : ""}`,
        );
        return false;
      }

      // Replay protection: check if this token was already used
      if (userId) {
        const tokenHash = crypto
          .createHash("sha256")
          .update(`${userId}:${token}`)
          .digest("hex");

        const wasUsed = await this.cacheManager.get(tokenHash);
        if (wasUsed) {
          this.logger.warn(`TOTP replay attempt detected for user ${userId}`);
          return false;
        }

        // Verify the token
        const result = await verify({
          token,
          secret,
        });

        if (result.valid) {
          // Mark token as used (TTL: 90 seconds)
          await this.cacheManager.set(tokenHash, true, 90000);
        }

        return result.valid;
      }

      // Fallback for backwards compatibility (no userId provided)
      const result = await verify({
        token,
        secret,
      });
      return result.valid;
    } catch (error) {
      this.logger.error("TOTP Verification failed due to an error");
      return false;
    }
  }

  /**
   * Encrypts the secret with versioning (v2)
   */
  encryptSecret(secret: string): string {
    if (!this.encryptionKey) throw new Error("Encryption key not initialized");

    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.encryptionKey, iv);

    let encrypted = cipher.update(secret, "utf8", "hex");
    encrypted += cipher.final("hex");

    const authTag = cipher.getAuthTag().toString("hex");

    // Format: v2:iv:encrypted:authTag
    return `v2:${iv.toString("hex")}:${encrypted}:${authTag}`;
  }

  /**
   * Decrypts the secret, supporting multiple versions (v1, v2) and key rotation
   */
  decryptSecret(encryptedData: string): string {
    const isVersioned = encryptedData.startsWith("v2:");
    const dataToDecrypt = isVersioned
      ? encryptedData.substring(3)
      : encryptedData;

    // 1. Try Primary Key
    try {
      return this.performDecryption(dataToDecrypt, this.encryptionKey);
    } catch (e) {
      // 2. Try Legacy Keys (Rotation Fallback)
      for (const legacyKey of this.legacyKeys) {
        try {
          return this.performDecryption(dataToDecrypt, legacyKey);
        } catch (err) {
          // Continue to next key if AuthTag fails
          continue;
        }
      }
      this.logger.error("Failed to decrypt 2FA secret with any available key");
      throw new Error("Decryption failure: No valid key found");
    }
  }

  private performDecryption(data: string, key: Buffer): string {
    try {
      const [ivHex, encrypted, authTagHex] = data.split(":");
      const iv = Buffer.from(ivHex, "hex");
      const authTag = Buffer.from(authTagHex, "hex");
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);

      decipher.setAuthTag(authTag);
      let decrypted = decipher.update(encrypted, "hex", "utf8");
      decrypted += decipher.final("utf8");
      return decrypted;
    } catch (error) {
      throw new Error("Decryption failure");
    }
  }

  /**
   * Helper for Lazy Migration: Verifies a token and returns a re-encrypted secret if needed
   */
  async verifyAndMigrate(
    token: string,
    encryptedSecret: string,
    userId?: string,
  ): Promise<{ valid: boolean; newSecretBlob?: string }> {
    try {
      const secret = this.decryptSecret(encryptedSecret);
      const isValid = await this.verifyToken(token, secret, userId);

      if (isValid && !encryptedSecret.startsWith("v2:")) {
        // Migrate to v2 (Current Key)
        // this.logger.log(`Lazy Migration: Upgrading 2FA secret to v2 for user ${userId}`);
        return { valid: true, newSecretBlob: this.encryptSecret(secret) };
      }

      return { valid: isValid };
    } catch (e) {
      return { valid: false };
    }
  }

  /**
   * Generates a set of backup codes
   */
  generateBackupCodes(): { codes: string[]; hashedCodes: string[] } {
    const codes = Array.from({ length: 10 }, () =>
      crypto.randomBytes(8).toString("hex").toUpperCase(),
    );

    const pepper = this.configService.get<string>("HASH_PEPPER") ?? "";
    const hashedCodes = codes.map((code) =>
      crypto.createHmac("sha256", pepper).update(code).digest("hex"),
    );

    return { codes, hashedCodes };
  }
}
