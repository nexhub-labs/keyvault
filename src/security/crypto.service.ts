import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import * as crypto from "crypto";
import * as argon2 from "argon2";

@Injectable()
export class CryptoService {
  private readonly logger = new Logger(CryptoService.name);
  private readonly hashPepper: string;

  constructor(private readonly configService: ConfigService) {
    this.hashPepper = this.configService.getOrThrow<string>("HASH_PEPPER");
  }

  /**
   * Applies an HMAC-SHA256 pepper to a client-provided hash.
   * This ensures that compromise of the database does not allow cracking the original clientHash,
   * and compromise of the clientHash (pass-the-hash) requires the database to exploit.
   */
  private applyPepper(clientHash: string): string {
    return crypto
      .createHmac("sha256", this.hashPepper)
      .update(clientHash)
      .digest("hex");
  }

  /**
   * Secures a client-provided hash by applying the HMAC pepper, then hashing
   * the result with Argon2id on the server.
   *
   * @param clientHash The hash sent from the client (e.g., Argon2id of Master Password + Auth Salt)
   * @returns A string in the standard Argon2 modular crypt format
   */
  async hashClientHash(clientHash: string): Promise<string> {
    if (!clientHash) {
      throw new Error("Client hash is required");
    }

    const peppered = this.applyPepper(clientHash);

    // Use parameters that match the frontend for consistency
    // Memory: 64MB, Iterations: 3, Parallelism: 1
    return argon2.hash(peppered, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
  }

  /**
   * HMAC-SHA256 hash of a value using the server pepper.
   * Used for backup codes and other short secrets where Argon2 is not needed.
   */
  hmacHash(value: string): string {
    return crypto
      .createHmac("sha256", this.hashPepper)
      .update(value)
      .digest("hex");
  }

  /**
   * Verifies that a given client hash matches the stored server hash.
   *
   * @param clientHash The incoming hash from the client
   * @param storedServerHash The full Argon2id string stored in the DB
   * @returns true if they match, false otherwise
   */
  async verifyClientHash(
    clientHash: string,
    storedServerHash: string,
  ): Promise<boolean> {
    if (!clientHash || !storedServerHash) {
      return false;
    }

    try {
      const peppered = this.applyPepper(clientHash);
      return await argon2.verify(storedServerHash, peppered);
    } catch (e) {
      this.logger.error(
        "Error verifying client hash",
        e instanceof Error ? e.message : "Unknown error",
      );
      return false;
    }
  }
}
