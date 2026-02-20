// src/schemas/recovery-request.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RecoveryRequestDocument = HydratedDocument<RecoveryRequest>;

@Schema({ timestamps: true })
export class RecoveryRequest {
    @Prop({ required: true })
    userId!: string;

    @Prop({ required: true, unique: true })
    requestId!: string; // Unique ID for this recovery attempt

    @Prop({ default: [] })
    approvedShards!: number[]; // Which shards have been approved [1, 2, 3]

    @Prop({ default: 'pending' })
    status!: string; // 'pending' | 'complete' | 'expired'

    @Prop({ required: true })
    expiresAt!: Date;
}

export const RecoveryRequestSchema = SchemaFactory.createForClass(RecoveryRequest);
