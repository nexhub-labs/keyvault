import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { HydratedDocument } from "mongoose";

export type TeamDocument = HydratedDocument<Team>;

@Schema({ timestamps: true })
export class Team {
  @Prop({ required: true })
  name!: string;

  @Prop({ required: true })
  ownerId!: string; // userId of the creator

  @Prop({
    type: [
      {
        userId: { type: String, required: true },
        role: {
          type: String,
          enum: ["OWNER", "ADMIN", "MEMBER"],
          default: "MEMBER",
        },
        status: {
          type: String,
          enum: ["active", "pending", "invited"],
          default: "active",
        },
      },
    ],
    default: [],
  })
  members!: { userId: string; role: string; status: string }[];

  @Prop({
    type: {
      require2FA: { type: Boolean, default: false },
      requireStrongPasswords: { type: Boolean, default: false },
    },
    default: { require2FA: false, requireStrongPasswords: false },
  })
  policies!: {
    require2FA: boolean;
    requireStrongPasswords: boolean;
  };
}

export const TeamSchema = SchemaFactory.createForClass(Team);
