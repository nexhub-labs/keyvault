import { Injectable, UnauthorizedException, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import * as crypto from "crypto";
import { ApiKey, ApiKeyDocument } from "../schemas/api-key.schema";

@Injectable()
export class ApiKeyService {
  private readonly logger = new Logger(ApiKeyService.name);

  constructor(
    @InjectModel(ApiKey.name) private apiKeyModel: Model<ApiKeyDocument>,
    private configService: ConfigService,
  ) {}

  private hashKey(key: string): string {
    const pepper = this.configService.get<string>("HASH_PEPPER") ?? "";
    return crypto.createHmac("sha256", pepper).update(key).digest("hex");
  }

  // ─────────────────────────────────────────────────────────────
  // SYSTEM KEY MANAGEMENT
  // ─────────────────────────────────────────────────────────────

  /**
   * Seed the system API key from env into DB on bootstrap.
   * Idempotent: skips if a matching system key already exists.
   */
  async seedSystemKey(): Promise<void> {
    const envKey = this.configService.get<string>("X_API_KEY");
    if (!envKey) {
      this.logger.warn(
        "X_API_KEY not set in environment. System API key not seeded.",
      );
      return;
    }

    const keyHash = this.hashKey(envKey);
    const existing = await this.apiKeyModel.findOne({
      type: "system",
      isActive: true,
    });

    if (existing && existing.keyHash === keyHash) {
      this.logger.log("System API key already seeded and matches env.");
      return;
    }

    // Deactivate any old system keys
    await this.apiKeyModel.updateMany({ type: "system" }, { isActive: false });

    // Create new system key record
    const prefix = envKey.substring(0, 7);
    await this.apiKeyModel.create({
      keyHash,
      prefix,
      name: "System API Key",
      type: "system",
      isActive: true,
    });

    this.logger.log(`System API key seeded (prefix: ${prefix}...)`);
  }

  /**
   * Validate an incoming API key.
   * 1. Fast path: check against X_API_KEY env var (system key)
   * 2. Slow path: hash and look up per-user keys in DB
   */
  async validateKey(apiKey: string): Promise<ApiKeyDocument | "system"> {
    // 1. Check system key from env (fast path)
    const systemKey = this.configService.get<string>("X_API_KEY");
    if (systemKey && apiKey === systemKey) {
      // Update lastUsedAt on the system key record (fire-and-forget)
      this.apiKeyModel
        .updateOne(
          { type: "system", isActive: true },
          { lastUsedAt: new Date() },
        )
        .exec()
        .catch(() => {
          /* non-critical */
        });
      return "system";
    }

    // 2. Check per-user/per-service DB keys (slow path)
    const keyHash = this.hashKey(apiKey);
    const keyDoc = await this.apiKeyModel.findOne({ keyHash, isActive: true });

    if (!keyDoc) {
      throw new UnauthorizedException("Invalid or inactive API key");
    }

    // Update last used timestamp
    keyDoc.lastUsedAt = new Date();
    await keyDoc.save();

    return keyDoc;
  }

  /**
   * Rotate the system API key.
   * Generates a new key, deactivates the old one immediately, and updates runtime config.
   * Returns the raw key (shown once, never again).
   */
  async rotateSystemKey(): Promise<{ rawKey: string; prefix: string }> {
    const rawKey = `nz_sys_${crypto.randomBytes(24).toString("hex")}`;
    const keyHash = this.hashKey(rawKey);
    const prefix = rawKey.substring(0, 7);

    // Deactivate all existing system keys
    await this.apiKeyModel.updateMany({ type: "system" }, { isActive: false });

    // Create the new system key
    await this.apiKeyModel.create({
      keyHash,
      prefix,
      name: "System API Key",
      type: "system",
      isActive: true,
    });

    // Update runtime config so validation uses the new key immediately
    // Note: The admin MUST also update the .env file for persistence across restarts
    this.configService.set("X_API_KEY", rawKey);

    this.logger.warn(
      `System API key rotated. New prefix: ${prefix}... Old key is DEAD.`,
    );

    return { rawKey, prefix };
  }

  /**
   * Get the status of the current system API key (for admin dashboard).
   */
  async getSystemKeyStatus(): Promise<{
    prefix: string;
    createdAt: Date;
    lastUsedAt: Date | null;
    isActive: boolean;
  } | null> {
    const systemKey = await this.apiKeyModel.findOne({
      type: "system",
      isActive: true,
    });
    if (!systemKey) return null;

    return {
      prefix: systemKey.prefix,
      createdAt: systemKey.createdAt,
      lastUsedAt: systemKey.lastUsedAt || null,
      isActive: systemKey.isActive,
    };
  }

  // ─────────────────────────────────────────────────────────────
  // PER-USER KEY MANAGEMENT
  // ─────────────────────────────────────────────────────────────

  async generateKey(
    userId: string,
    name: string,
    teamId?: string,
    projectId?: string,
  ): Promise<{ apiKey: string }> {
    const rawKey = `nz_live_${crypto.randomBytes(24).toString("hex")}`;
    const keyHash = this.hashKey(rawKey);
    const prefix = rawKey.substring(0, 7);

    await this.apiKeyModel.create({
      keyHash,
      prefix,
      name,
      type: "user",
      userId,
      teamId,
      projectId,
      isActive: true,
    });

    return { apiKey: rawKey };
  }

  async revokeKey(keyHash: string, userId: string): Promise<void> {
    await this.apiKeyModel.updateOne({ keyHash, userId }, { isActive: false });
  }

  async listKeys(userId: string): Promise<ApiKey[]> {
    return this.apiKeyModel.find({ userId }).exec();
  }
}
