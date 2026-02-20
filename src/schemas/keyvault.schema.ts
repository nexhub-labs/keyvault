// src/schemas/keyvault.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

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

  @Prop({ required: true, default: 'aes-256-gcm' })
  algorithm!: string;

  @Prop({ enum: ['password', 'env_var', 'key'], default: 'password' })
  secretType!: string;

  @Prop()
  projectId?: string; // Optional project grouping

  @Prop()
  teamId?: string; // Optional team ownership

  createdAt?: Date;
  updatedAt?: Date;
}

export const KeyVaultSchema = SchemaFactory.createForClass(KeyVault);
KeyVaultSchema.index({ userId: 1, keyName: 1 }, { unique: true });
