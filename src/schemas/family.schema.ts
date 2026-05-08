import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { HydratedDocument } from "mongoose";

export type FamilyDocument = HydratedDocument<Family>;

@Schema({ timestamps: true })
export class Family {
  @Prop({ required: true })
  name!: string;

  @Prop({ required: true })
  ownerId!: string;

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
          enum: ["active", "pending", "invited", "suspended"],
          default: "active",
        },
      },
    ],
    default: [],
  })
  members!: { userId: string; role: string; status: string }[];
}

export const FamilySchema = SchemaFactory.createForClass(Family);
