import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type WebhookEventDocument = WebhookEvent & Document;

@Schema({ timestamps: true })
export class WebhookEvent {
    @Prop({ required: true, unique: true })
    eventId!: string; // Stripe Event ID or Paystack Reference

    @Prop({ required: true })
    gateway!: 'stripe' | 'paystack';

    @Prop({ required: true })
    status!: 'processed' | 'failed';

    @Prop()
    error?: string;
}

export const WebhookEventSchema = SchemaFactory.createForClass(WebhookEvent);
