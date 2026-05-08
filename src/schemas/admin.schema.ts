import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Document } from "mongoose";

export type AdminDocument = Admin & Document;

export enum AdminRole {
  SUPERADMIN = "SUPERADMIN",
  PLATFORM_ADMIN = "PLATFORM_ADMIN",
  SUPPORT = "SUPPORT",
}

@Schema({ timestamps: true })
export class Admin {
  @Prop({ required: true, unique: true })
  userId!: string;

  @Prop({ required: true, enum: AdminRole, default: AdminRole.SUPPORT })
  role!: AdminRole;

  @Prop({ required: true, default: "MANUAL_PROVISION" })
  createdBy!: string;

  @Prop()
  lastActive?: Date;

  @Prop({ type: [String], default: [] })
  allowedIps!: string[];

  @Prop({ default: true })
  isActive!: boolean;
}

export const AdminSchema = SchemaFactory.createForClass(Admin);
