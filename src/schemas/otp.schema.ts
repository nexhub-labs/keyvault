// src/schemas/otp.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type OtpDocument = HydratedDocument<Otp>;

@Schema({ timestamps: true })
export class Otp {
    @Prop({ required: true })
    userId!: string;

    @Prop({ required: true })
    code!: string; // Hashed OTP code

    @Prop({ required: true })
    purpose!: string; // 'recovery' | 'login' | etc.

    @Prop({ required: true })
    expiresAt!: Date;

    @Prop({ default: false })
    used!: boolean;
}

export const OtpSchema = SchemaFactory.createForClass(Otp);
