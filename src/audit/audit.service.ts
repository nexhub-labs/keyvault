import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import * as mongoose from "mongoose";
import { AuditLog, AuditLogDocument } from "../schemas/audit-log.schema";
import { ConfigService } from "@nestjs/config";
import { SanitizationService } from "../security/sanitization/sanitization.service";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { AuditLogFilterDto } from "./dto/audit-log-filter.dto";

@Injectable()
export class AuditService implements OnModuleInit {
  private readonly logger = new Logger(AuditService.name);
  private readonly logFilePath = path.join(
    process.cwd(),
    "logs",
    "security-audit.jsonl",
  );
  private lastSignature: string = "0".repeat(64); // Genesis signature
  private auditSecret: string;

  constructor(
    @InjectModel(AuditLog.name) private auditLogModel: Model<AuditLogDocument>,
    private configService: ConfigService,
    private sanitizationService: SanitizationService,
  ) {
    this.auditSecret =
      this.configService.getOrThrow<string>("AUDIT_LOG_SECRET");
  }

  async onModuleInit() {
    // Ensure logs directory exists
    const logDir = path.dirname(this.logFilePath);
    if (!fs.existsSync(logDir)) {
      fs.mkdirSync(logDir, { recursive: true });
    }

    // Initialize lastSignature from the last file entry if it exists
    await this.initializeSignatureChain();
  }

  private async initializeSignatureChain() {
    if (fs.existsSync(this.logFilePath)) {
      try {
        const logs = fs
          .readFileSync(this.logFilePath, "utf8")
          .trim()
          .split("\n");
        if (logs.length > 0 && logs[0] !== "") {
          const lastLog = JSON.parse(logs[logs.length - 1]);
          if (lastLog && lastLog.signature) {
            this.lastSignature = lastLog.signature;
            // this.logger.log('Audit signature chain initialized from persistent logs.');
          }
        }
      } catch (error) {
        this.logger.error(
          "Failed to initialize audit signature chain from file. Starting fresh.",
          error,
        );
      }
    }
  }

  private generateSignature(data: unknown, previousSignature: string): string {
    const hmac = crypto.createHmac("sha256", this.auditSecret);
    const payload = JSON.stringify(data) + previousSignature;
    return hmac.update(payload).digest("hex");
  }

  async log(entry: Partial<AuditLog>) {
    const timestamp = new Date().toISOString();
    const previousSignature = this.lastSignature;

    // Sanitize entry metadata before logging to prevent sensitive data leakage
    const sanitizedEntry = {
      ...entry,
      metadata: entry.metadata
        ? (this.sanitizationService.sanitizeOutput(entry.metadata) as Record<
            string,
            unknown
          >)
        : undefined,
    };

    const fullEntry = {
      ...sanitizedEntry,
      timestamp,
      previousSignature,
    };

    // 1. Calculate Signature
    const signature = this.generateSignature(fullEntry, previousSignature);
    this.lastSignature = signature;

    const finalEntry = { ...fullEntry, signature };

    // 2. Persist to MongoDB (Hot Storage)
    try {
      await this.auditLogModel.create(finalEntry);
    } catch (error) {
      this.logger.error("Failed to save audit log to database", error);
    }

    // 3. Persist to JSONL File (Cold Storage / Immutable)
    try {
      fs.appendFileSync(
        this.logFilePath,
        JSON.stringify(finalEntry) + "\n",
        "utf8",
      );
    } catch (error) {
      this.logger.error("Failed to append to audit log file", error);
    }

    // 4. Log to console if high severity
    if (
      entry.severity === "CRITICAL" ||
      entry.severity === "CRITICAL_ADMIN" ||
      entry.severity === "WARN"
    ) {
      this.logger.warn(
        `Security Event [${entry.severity}]: ${entry.action} by ${entry.userId} on ${entry.resourceType} ${entry.resourceId}`,
      );
    }
  }

  async verifyChain(): Promise<{
    valid: boolean;
    errorIndex?: number;
    message?: string;
  }> {
    if (!fs.existsSync(this.logFilePath)) {
      return { valid: true }; // No logs is a valid state
    }

    try {
      const logs = fs.readFileSync(this.logFilePath, "utf8").trim().split("\n");
      let expectedPreviousSignature = "0".repeat(64);

      for (let i = 0; i < logs.length; i++) {
        if (logs[i] === "") continue;
        const entry = JSON.parse(logs[i]);
        const { signature, ...dataWithoutSignature } = entry;

        // 1. Verify previous signature match
        if (entry.previousSignature !== expectedPreviousSignature) {
          return {
            valid: false,
            errorIndex: i,
            message: "Previous signature mismatch",
          };
        }

        // 2. Re-calculate and verify current signature
        const calculatedSignature = this.generateSignature(
          dataWithoutSignature,
          expectedPreviousSignature,
        );
        if (signature !== calculatedSignature) {
          return {
            valid: false,
            errorIndex: i,
            message: "Signature integrity violation",
          };
        }

        expectedPreviousSignature = signature;
      }

      return { valid: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      return { valid: false, message: `Verification failed: ${message}` };
    }
  }

  async getLogs(filter: AuditLogFilterDto) {
    const query: mongoose.QueryFilter<AuditLogDocument> = {};

    if (filter.userId) query.userId = filter.userId;
    if (filter.action) query.action = filter.action;
    if (filter.resourceType) query.resourceType = filter.resourceType;

    // RBAC Scoping: If allowedTeamIds is provided, restrict query
    if (filter.allowedTeamIds && filter.allowedTeamIds.length > 0) {
      query.$or = [
        { "metadata.teamId": { $in: filter.allowedTeamIds } },
        { resourceType: "Team", resourceId: { $in: filter.allowedTeamIds } },
      ];
    }

    if (filter.startDate || filter.endDate) {
      query.timestamp = {};
      if (filter.startDate)
        query.timestamp.$gte = new Date(filter.startDate).toISOString();
      if (filter.endDate)
        query.timestamp.$lte = new Date(filter.endDate).toISOString();
    }

    const page = filter.page || 1;
    const limit = filter.limit || 20;
    const skip = (page - 1) * limit;

    const [logs, total] = await Promise.all([
      this.auditLogModel
        .find(query)
        .sort({ timestamp: -1 }) // Newest first
        .skip(skip)
        .limit(limit)
        .exec(),
      this.auditLogModel.countDocuments(query).exec(),
    ]);

    return {
      data: logs,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
}
