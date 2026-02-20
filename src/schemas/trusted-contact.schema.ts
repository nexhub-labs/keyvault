// src/schemas/trusted-contact.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TrustedContactDocument = HydratedDocument<TrustedContact>;

@Schema({ timestamps: true })
export class TrustedContact {
    @Prop({ required: true })
    userId!: string; // The vault owner

    @Prop({ required: true })
    contactEmail!: string;

    @Prop({ required: true })
    keyShard!: string; // Encrypted Shamir shard

    @Prop({ required: true })
    shardIndex!: number; // 1, 2, or 3

    @Prop({ default: 'pending' })
    status!: string; // 'pending' | 'approved' | 'expired'

    @Prop()
    magicLinkToken?: string;

    @Prop()
    magicLinkExpiry?: Date;
}

export const TrustedContactSchema = SchemaFactory.createForClass(TrustedContact);
