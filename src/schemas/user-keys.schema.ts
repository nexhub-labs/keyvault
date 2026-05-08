// src/schemas/user-keys.schema.ts
import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { HydratedDocument } from "mongoose";
import type { AuthenticatorTransportFuture } from "@simplewebauthn/types";

export type UserKeysDocument = HydratedDocument<UserKeys>;

@Schema({ timestamps: true })
export class UserKeys {
  @Prop({ required: true, unique: true })
  userId!: string;

  @Prop({ required: true })
  recoveryKeyHash!: string; // Hashed recovery key for validation

  @Prop({ required: true })
  masterPasswordHash!: string; // Hashed master password (PBKDF2)

  @Prop({ required: true })
  masterPasswordSalt!: string; // Salt for master password derivation

  @Prop({ required: true })
  vaultSalt!: string; // Salt for vault encryption key derivation

  // Argon2id Double-Hashing Fields
  @Prop()
  pendingSalt?: string; // Server-issued auth salt during registration (cleared post-commit)

  @Prop({ default: 1 })
  pepperVersion?: number; // For lazy pepper rotation strategy

  @Prop({ index: true })
  email?: string; // User's email for OTP

  @Prop({ required: true })
  wrappedMasterSeed!: string; // Master Seed encrypted with the user's password

  @Prop({ required: true })
  wrappedMasterSeedIv!: string; // IV for the wrappedMasterSeed

  // 2FA Fields
  @Prop()
  twoFactorSecret?: string; // Encrypted TOTP secret

  @Prop({ default: false })
  twoFactorEnabled!: boolean;

  @Prop({ type: [String], default: [] })
  twoFactorBackupCodes!: string[]; // Hashed backup codes

  // Asymmetric Key Pair (Zero-Knowledge Sharing)
  @Prop()
  publicKey?: string; // PEM or SPKI format

  @Prop()
  encryptedPrivateKey?: string; // Encrypted with MasterKey

  @Prop()
  privateKeyIv?: string;

  // --- Hardened Security: Passkeys & Hardware Unlock ---

  @Prop({
    type: [
      {
        credentialID: { type: String, required: true },
        publicKey: { type: String, required: true }, // Binary/Base64
        counter: { type: Number, required: true },
        transports: { type: [String] }, // Cast to AuthenticatorTransportFuture[] in service
        nickname: { type: String },
        hardwareWrappedMasterSeed: { type: String },
        hardwareWrappedMasterSeedIv: { type: String },
      },
    ],
    default: [],
  })
  passkeys!: {
    credentialID: string;
    publicKey: string;
    counter: number;
    transports?: AuthenticatorTransportFuture[];
    nickname?: string;
    hardwareWrappedMasterSeed?: string;
    hardwareWrappedMasterSeedIv?: string;
  }[];
}

export const UserKeysSchema = SchemaFactory.createForClass(UserKeys);
