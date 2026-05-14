// src/schemas/keyvault.schema.ts
import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { HydratedDocument } from "mongoose";

export type KeyVaultDocument = HydratedDocument<KeyVault>;

@Schema({ timestamps: true }) // Automatically adds createdAt and updatedAt
export class KeyVault {
  @Prop({ required: true }) // userId from Supabase
  userId!: string;

  @Prop({ required: true })
  keyName!: string;

  @Prop({ required: true })
  encryptedData!: string; // The full encrypted blob from the frontend

  @Prop({ required: true })
  iv!: string; // Still need the IV from the frontend

  @Prop({ required: true, default: "aes-256-gcm" })
  algorithm!: string;

  @Prop({ enum: ["password", "env_var", "key"], default: "password" })
  secretType!: string;

  @Prop()
  projectId?: string; // Optional project grouping

  @Prop()
  teamId?: string; // Optional team ownership

  @Prop()
  familyId?: string; // Optional family ownership

  @Prop({ type: [String], default: [] })
  tags!: string[]; // Flexible tagging

  @Prop({ default: "Unassigned" })
  folder!: string; // Hierarchical folder support

  @Prop({ default: false })
  isDeleted!: boolean; // Soft-delete support

  @Prop()
  deletedAt?: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export const KeyVaultSchema = SchemaFactory.createForClass(KeyVault);

// Uniqueness constraints
KeyVaultSchema.index({ userId: 1, keyName: 1 }, { unique: true });
KeyVaultSchema.index(
  { teamId: 1, keyName: 1 },
  { unique: true, partialFilterExpression: { teamId: { $exists: true } } },
);
KeyVaultSchema.index(
  { familyId: 1, keyName: 1 },
  { unique: true, partialFilterExpression: { familyId: { $exists: true } } },
);

// Query performance — every read filters on isDeleted
KeyVaultSchema.index({ userId: 1, isDeleted: 1 });
KeyVaultSchema.index({ teamId: 1, isDeleted: 1 });
KeyVaultSchema.index({ familyId: 1, isDeleted: 1 });
KeyVaultSchema.index({ projectId: 1, isDeleted: 1 });
