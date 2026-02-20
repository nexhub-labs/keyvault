import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { FamilyService } from './family.service';
import { FamilyController } from './family.controller';
import { Family, FamilySchema } from '../schemas/family.schema';
import { FamilyKey, FamilyKeySchema } from '../schemas/family-keys.schema';
import { Otp, OtpSchema } from '../schemas/otp.schema';
import { SupabaseModule } from '../supabase/supabase.module';
import { EmailService } from '../email/email.service';
import { PricingModule } from '../pricing/pricing.module';

@Module({
    imports: [
        MongooseModule.forFeature([
            { name: Family.name, schema: FamilySchema },
            { name: FamilyKey.name, schema: FamilyKeySchema },
            { name: Otp.name, schema: OtpSchema },
        ]),
        SupabaseModule,
        PricingModule,
    ],
    controllers: [FamilyController],
    providers: [FamilyService, EmailService],
    exports: [FamilyService],
})
export class FamilyModule { }
