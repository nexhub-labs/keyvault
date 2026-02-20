// src/schemas/team-keys.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TeamKeyDocument = HydratedDocument<TeamKey>;

@Schema({ timestamps: true })
export class TeamKey {
    @Prop({ required: true })
    teamId!: string;

    @Prop({ required: true })
    userId!: string;

    @Prop({ required: true })
    encryptedTeamKey!: string; // The Team Vault Key wrapped with the user's Public Key

    @Prop({ required: true })
    iv!: string; // IV for the wrapped key if applicable

    @Prop({ required: true, default: 1 })
    keyVersion!: number; // For rotation tracking
}

export const TeamKeySchema = SchemaFactory.createForClass(TeamKey);
TeamKeySchema.index({ teamId: 1, userId: 1 }, { unique: true });
TeamKeySchema.index({ teamId: 1, keyVersion: 1 });
