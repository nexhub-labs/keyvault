import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Document } from "mongoose";
import { TierType } from "../pricing/pricing.types";

export type UserSubscriptionDocument = UserSubscription & Document;

@Schema({ timestamps: true })
export class UserSubscription {
  @Prop({ required: true, unique: true })
  userId!: string;

  @Prop({
    required: true,
    enum: ["free", "individual", "family", "team"],
    default: "free",
  })
  tier!: TierType;

  @Prop({
    required: true,
    enum: ["active", "past_due", "canceled", "frozen"],
    default: "active",
  })
  status!: string;

  @Prop()
  stripeCustomerId?: string;

  @Prop()
  stripeSubscriptionId?: string;

  @Prop()
  paystackCustomerId?: string;

  @Prop()
  paystackSubscriptionId?: string;

  @Prop({ enum: ["stripe", "paystack"], default: "stripe" })
  gateway!: string;

  @Prop()
  currentPeriodEnd?: Date;

  @Prop()
  lastSyncedAt?: Date;

  @Prop()
  lastDeviceId?: string;

  @Prop({ default: true })
  is2FAAllowed!: boolean;
}

export const UserSubscriptionSchema =
  SchemaFactory.createForClass(UserSubscription);
