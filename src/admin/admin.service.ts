import { Injectable, ForbiddenException } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import { Admin, AdminDocument, AdminRole } from "../schemas/admin.schema";
import {
  SystemConfig,
  SystemConfigDocument,
} from "../schemas/system-config.schema";
import { KeyVault, KeyVaultDocument } from "../schemas/keyvault.schema";
import {
  UserSubscription,
  UserSubscriptionDocument,
} from "../schemas/user-subscription.schema";
import { Team, TeamDocument } from "../schemas/team.schema";
import { Project, ProjectDocument } from "../schemas/project.schema";
import { UserKeys, UserKeysDocument } from "../schemas/user-keys.schema";
import { ConfigService } from "@nestjs/config";
import { AuditService } from "../audit/audit.service";
import * as crypto from "crypto";

// Typed shapes for SystemConfig values
interface AdminSecretTokenValue {
  hash?: string;
  graceHash?: string | null;
  graceExpiresAt?: string | Date | null;
}

interface MaintenanceModeValue {
  enabled?: boolean;
}

function asAdminSecretToken(v: unknown): AdminSecretTokenValue {
  if (v && typeof v === 'object') return v as AdminSecretTokenValue;
  return {};
}

function asMaintenanceMode(v: unknown): MaintenanceModeValue {
  if (v && typeof v === 'object') return v as MaintenanceModeValue;
  return {};
}

@Injectable()
export class AdminService {
  constructor(
    @InjectModel(Admin.name) private adminModel: Model<AdminDocument>,
    @InjectModel(SystemConfig.name)
    private configModel: Model<SystemConfigDocument>,
    @InjectModel(KeyVault.name) private keyVaultModel: Model<KeyVaultDocument>,
    @InjectModel(UserSubscription.name)
    private subscriptionModel: Model<UserSubscriptionDocument>,
    @InjectModel(Team.name) private teamModel: Model<TeamDocument>,
    @InjectModel(Project.name) private projectModel: Model<ProjectDocument>,
    @InjectModel(UserKeys.name) private userKeysModel: Model<UserKeysDocument>,
    private configService: ConfigService,
    private auditService: AuditService,
  ) { }

  async isAdmin(userId: string): Promise<boolean> {
    const admin = await this.adminModel
      .findOne({ userId, isActive: true })
      .exec();
    return !!admin;
  }

  async getAdminRole(userId: string): Promise<AdminRole | null> {
    const admin = await this.adminModel
      .findOne({ userId, isActive: true })
      .exec();
    return admin ? admin.role : null;
  }

  async getAdmin(userId: string): Promise<Admin | null> {
    return this.adminModel.findOne({ userId, isActive: true }).exec();
  }

  private hashToken(token: string): string {
    const pepper = this.configService.get<string>("HASH_PEPPER") ?? "";
    return crypto.createHmac("sha256", pepper).update(token).digest("hex");
  }

  async validateSecretToken(token: string): Promise<boolean> {
    const envSecret = this.configService.get<string>("SUPERADMIN_SECRET_TOKEN");

    // Check for rotated secret hash in DB first
    const dbConfig = await this.configModel
      .findOne({ key: "admin_secret_token" })
      .exec();

    const hashesToTry: string[] = [];

    const tokenValue = asAdminSecretToken(dbConfig?.value);
    if (tokenValue.hash) {
      hashesToTry.push(tokenValue.hash);

      // Grace period check (5 minutes)
      if (tokenValue.graceHash && tokenValue.graceExpiresAt) {
        const now = new Date();
        if (now < new Date(String(tokenValue.graceExpiresAt))) {
          hashesToTry.push(tokenValue.graceHash);
        }
      }
    } else if (envSecret) {
      hashesToTry.push(this.hashToken(envSecret));
    }

    if (hashesToTry.length === 0 || !token) return false;

    try {
      const incomingHash = this.hashToken(token);
      const incomingBuffer = Buffer.from(incomingHash);

      // Verify against all valid hashes using timing-safe comparison
      for (const storedHash of hashesToTry) {
        const storedBuffer = Buffer.from(storedHash);
        if (storedBuffer.length === incomingBuffer.length) {
          if (crypto.timingSafeEqual(storedBuffer, incomingBuffer)) {
            // Successful validation - if a grace hash was used or expired, clean it up
            if (tokenValue.graceHash) {
              await this.configModel
                .updateOne(
                  { key: "admin_secret_token" },
                  {
                    $set: {
                      "value.graceHash": null,
                      "value.graceExpiresAt": null,
                    },
                  },
                )
                .exec();
            }
            return true;
          }
        }
      }

      // If we didn't return true, check if we need to clean up an expired graceHash regardless
      if (tokenValue.graceHash && tokenValue.graceExpiresAt) {
        if (new Date() > new Date(String(tokenValue.graceExpiresAt))) {
          await this.configModel
            .updateOne(
              { key: "admin_secret_token" },
              {
                $set: { "value.graceHash": null, "value.graceExpiresAt": null },
              },
            )
            .exec();
        }
      }

      return false;
    } catch (err) {
      return false;
    }
  }

  async updateLastActive(userId: string): Promise<void> {
    await this.adminModel
      .updateOne({ userId }, { lastActive: new Date() })
      .exec();
  }

  async setMaintenanceMode(enabled: boolean, userId: string): Promise<void> {
    await this.configModel
      .updateOne(
        { key: "maintenance_mode" },
        {
          value: { enabled },
          updatedBy: userId,
          updatedAt: new Date(),
        },
        { upsert: true },
      )
      .exec();
  }

  async isMaintenanceMode(): Promise<boolean> {
    const config = await this.configModel
      .findOne({ key: "maintenance_mode" })
      .exec();
    const modeValue = asMaintenanceMode(config?.value);
    return !!modeValue.enabled;
  }

  async getSystemStats() {
    const [
      totalUsers,
      totalVaults,
      activeSubscriptions,
      totalTeams,
      totalProjects,
      premiumUsers,
    ] = await Promise.all([
      this.subscriptionModel.countDocuments({}).exec(),
      this.keyVaultModel.countDocuments({}).exec(),
      this.subscriptionModel.countDocuments({ status: "active" }).exec(),
      this.teamModel.countDocuments({}).exec(),
      this.projectModel.countDocuments({}).exec(),
      this.subscriptionModel
        .countDocuments({ tier: { $ne: "free" }, status: "active" })
        .exec(),
    ]);

    return {
      overview: {
        totalUsers,
        totalVaults,
        totalTeams,
        totalProjects,
      },
      billing: {
        activeSubscriptions,
        premiumUsers,
        premiumRatio:
          totalUsers > 0 ? (premiumUsers / totalUsers).toFixed(4) : 0,
      },
      health: {
        maintenanceMode: await this.isMaintenanceMode(),
        timestamp: new Date().toISOString(),
      },
    };
  }

  /**
   * Monitoring for 2FA Secret Migration
   */
  async getSecurityStats() {
    const [totalWith2FA, migratedV2, legacyV1] = await Promise.all([
      this.userKeysModel
        .countDocuments({
          twoFactorEnabled: true,
          twoFactorSecret: { $ne: null },
        })
        .exec(),
      this.userKeysModel
        .countDocuments({ twoFactorSecret: { $regex: /^v2:/ } })
        .exec(),
      this.userKeysModel
        .countDocuments({
          twoFactorEnabled: true,
          twoFactorSecret: { $ne: null, $not: /^v2:/ },
        })
        .exec(),
    ]);

    return {
      twoFactorMigration: {
        totalEnabled: totalWith2FA,
        migratedCount: migratedV2,
        legacyCount: legacyV1,
        migrationProgress:
          totalWith2FA > 0 ? (migratedV2 / totalWith2FA).toFixed(4) : 1,
        status: legacyV1 === 0 ? "COMPLETE" : "IN_PROGRESS",
      },
      timestamp: new Date().toISOString(),
    };
  }

  async rotateAdminToken(userId: string): Promise<string> {
    const newToken = crypto.randomBytes(32).toString("hex");
    const hashedToken = this.hashToken(newToken);

    const currentConfig = await this.configModel
      .findOne({ key: "admin_secret_token" })
      .exec();
    const oldHash = asAdminSecretToken(currentConfig?.value).hash;

    await this.configModel
      .updateOne(
        { key: "admin_secret_token" },
        {
          value: {
            hash: hashedToken,
            graceHash: oldHash || null,
            graceExpiresAt: new Date(Date.now() + 5 * 60 * 1000), // 5 minutes transition
          },
          updatedBy: userId,
          updatedAt: new Date(),
        },
        { upsert: true },
      )
      .exec();

    return newToken; // Return plain-text once
  }

  async logCriticalAction(
    userId: string,
    action: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    // Hardening: Ensure sensitive data patterns are not logged in metadata
    let sanitizedMetadata = metadata;
    if (metadata && typeof metadata === "object") {
      sanitizedMetadata = { ...metadata };
      // Strip any common secret/token keys if accidentally passed
      const sensitiveKeys = ["token", "secret", "password", "key", "otp"];
      for (const k of Object.keys(sanitizedMetadata)) {
        if (sensitiveKeys.some((s) => k.toLowerCase().includes(s))) {
          sanitizedMetadata[k] = "[REDACTED]";
        }
      }
    }

    await this.auditService.log({
      userId,
      action,
      resourceType: "SYSTEM",
      resourceId: "GLOBAL",
      status: "SUCCESS",
      severity: "CRITICAL_ADMIN",
      actorType: "ADMIN",
      ipAddress: "INTERNAL",
      userAgent: "SYSTEM_ADMIN_CONTROLLER",
      metadata: sanitizedMetadata,
    });
  }
}
