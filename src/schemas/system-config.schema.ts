import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Document } from "mongoose";

export type SystemConfigDocument = SystemConfig & Document;

@Schema({ timestamps: true })
export class SystemConfig {
    @Prop({ required: true, unique: true })
    key!: string;

    @Prop({ type: Object, required: true })
    value: unknown;

    @Prop()
    description?: string;

    @Prop({ required: true })
    updatedBy!: string; // userId of the admin
}

export const SystemConfigSchema = SchemaFactory.createForClass(SystemConfig);
