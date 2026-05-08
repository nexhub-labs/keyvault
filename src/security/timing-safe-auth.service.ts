import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import * as crypto from "crypto";
import * as argon2 from "argon2";

@Injectable()
export class TimingSafeAuthService implements OnModuleInit {
  private readonly logger = new Logger(TimingSafeAuthService.name);
  private readonly saltHmacKey: string;
  private dummyHash: string = "";

  constructor(private readonly configService: ConfigService) {
    this.saltHmacKey = this.configService.getOrThrow<string>("SALT_HMAC_KEY");
  }

  async onModuleInit() {
    // Pre-warm the dummy hash on startup so it's ready for immediate use
    this.logger.log("Pre-warming timing-safe dummy hash...");

    // This MUST match the parameters used in CryptoService
    this.dummyHash = await argon2.hash("dummy_peppered_hash", {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });

    this.logger.log("Dummy hash pre-warmed successfully.");
  }

  /**
   * Derives a determinable, indistinguishable fake salt for a non-existent user.
   * This prevents user enumeration via the "auth-salt" retrieval endpoint.
   *
   * @param identifier The lookup identifier (email or userId)
   * @returns A 32-byte hex string (64 characters) matching real salts
   */
  deriveFakeSalt(identifier: string): string {
    const normalizedIdentifier = identifier.toLowerCase().trim();
    return crypto
      .createHmac("sha256", this.saltHmacKey)
      .update(normalizedIdentifier)
      .digest("hex");
  }

  /**
   * Executes a dummy Argon2 verification to equalize response timing
   * for login attempts against non-existent users.
   */
  async dummyVerify(): Promise<boolean> {
    try {
      if (!this.dummyHash) {
        // Fallback in rare case where dummy hash isn't initialized yet
        await new Promise((resolve) => setTimeout(resolve, 300));
        return false;
      }
      return await argon2.verify(this.dummyHash, "random_attempt_data");
    } catch (_e) {
      return false;
    }
  }
}
