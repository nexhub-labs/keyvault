import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type EmergencyAccessDocument = HydratedDocument<EmergencyAccess>;

@Schema({ timestamps: true })
export class EmergencyAccess {
    @Prop({ required: true })
    ownerId!: string; // The vault owner

    @Prop({ required: true })
    contactEmail!: string; // The trusted contact

    @Prop({ required: true, enum: ['pending', 'cooling_off', 'granted', 'denied', 'expired'], default: 'pending' })
    status!: string;

    @Prop({ required: true })
    expiresAt!: Date; // For cooling-off period end

    @Prop()
    requestId?: string; // Unique ID for magic link

    @Prop()
    denialReason?: string;
}

export const EmergencyAccessSchema = SchemaFactory.createForClass(EmergencyAccess);
