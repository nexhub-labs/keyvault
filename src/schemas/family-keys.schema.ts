import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type FamilyKeyDocument = HydratedDocument<FamilyKey>;

@Schema({ timestamps: true })
export class FamilyKey {
    @Prop({ required: true })
    familyId!: string;

    @Prop({ required: true })
    userId!: string;

    @Prop({ required: true })
    encryptedFamilyKey!: string;

    @Prop({ required: true })
    iv!: string;

    @Prop({ required: true, default: 1 })
    keyVersion!: number;
}

export const FamilyKeySchema = SchemaFactory.createForClass(FamilyKey);
FamilyKeySchema.index({ familyId: 1, userId: 1 }, { unique: true });
FamilyKeySchema.index({ familyId: 1, keyVersion: 1 });
