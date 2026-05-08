import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Document } from "mongoose";

export type AuditLogDocument = AuditLog & Document;

@Schema({ timestamps: true })
export class AuditLog {
  @Prop({ required: true, index: true })
  userId!: string;

  @Prop({ required: true, index: true })
  action!: string; // e.g., 'VAULT_ITEM_DELETE', 'TEAM_MEMBER_INVITE'

  @Prop({ required: true })
  resourceId!: string;

  @Prop({ required: true, index: true })
  resourceType!: string; // e.g., 'VaultItem', 'Team', 'Project'

  @Prop({ required: true, enum: ["SUCCESS", "FAILURE", "DENIED"], index: true })
  status!: string;

  @Prop({
    required: true,
    enum: ["INFO", "WARN", "CRITICAL", "CRITICAL_ADMIN"],
    index: true,
  })
  severity!: string;

  @Prop({
    required: true,
    enum: ["USER", "ADMIN", "SYSTEM", "API_KEY"],
    index: true,
  })
  actorType!: string;

  @Prop({ required: true })
  ipAddress!: string;

  @Prop({ required: true })
  userAgent!: string;

  @Prop({ type: Object })
  metadata?: Record<string, unknown>;

  @Prop({ required: true })
  signature!: string; // HMAC-SHA256 signature for tamper evidence

  @Prop({ required: true })
  previousSignature!: string; // The signature of the log entry immediately preceding this one
}

export const AuditLogSchema = SchemaFactory.createForClass(AuditLog);

// Index for chronological retrieval and verification
AuditLogSchema.index({ createdAt: 1 });
AuditLogSchema.index({ userId: 1, createdAt: -1 });
AuditLogSchema.index({ "metadata.teamId": 1 }); // Optimize Team Scoping
AuditLogSchema.index({ resourceId: 1 }); // Optimize Resource lookups

// Immutability Enforcement: Block updates and deletions
AuditLogSchema.pre("save", function (this: AuditLogDocument) {
  if (!this.isNew) {
    throw new Error("Audit logs are immutable and cannot be updated.");
  }
});

const blockAction = () => {
  throw new Error(
    "Audit logs are immutable and cannot be deleted or modified.",
  );
};

AuditLogSchema.pre("updateOne", blockAction);
AuditLogSchema.pre("updateMany", blockAction);
AuditLogSchema.pre("findOneAndUpdate", blockAction);
AuditLogSchema.pre("findOneAndReplace", blockAction);
AuditLogSchema.pre("deleteOne", blockAction);
AuditLogSchema.pre("deleteMany", blockAction);
AuditLogSchema.pre("findOneAndDelete", blockAction);
