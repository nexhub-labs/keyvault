import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Document } from "mongoose";

export type ApiKeyDocument = ApiKey & Document;

@Schema({ timestamps: true })
export class ApiKey {
  @Prop({ required: true, unique: true })
  keyHash!: string;

  @Prop({ required: true })
  prefix!: string; // First 7 characters for identification, e.g., 'nz_live_' or 'nz_sys_'

  @Prop({ required: true })
  name!: string; // Human-readable name

  @Prop({ type: String, enum: ["user", "system"], default: "user" })
  type!: string; // 'user' = per-user key, 'system' = server-wide API key

  @Prop({ type: String })
  userId?: string; // Optional for system keys

  @Prop({ type: String })
  teamId?: string;

  @Prop({ type: String })
  projectId?: string;

  @Prop({ default: true })
  isActive!: boolean;

  @Prop()
  lastUsedAt?: Date;

  @Prop()
  expiresAt?: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export const ApiKeySchema = SchemaFactory.createForClass(ApiKey);

// Index for fast lookups by user
ApiKeySchema.index({ userId: 1 });
