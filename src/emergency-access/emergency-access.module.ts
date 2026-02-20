import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { EmergencyAccessService } from './emergency-access.service';
import { EmergencyAccessController } from './emergency-access.controller';
import { EmergencyAccess, EmergencyAccessSchema } from '../schemas/emergency-access.schema';
import { PricingModule } from '../pricing/pricing.module';
import { EmailModule } from '../email/email.module';
import { RecoveryModule } from '../recovery/recovery.module';

@Module({
    imports: [
        MongooseModule.forFeature([{ name: EmergencyAccess.name, schema: EmergencyAccessSchema }]),
        PricingModule,
        EmailModule,
        RecoveryModule,
    ],
    providers: [EmergencyAccessService],
    controllers: [EmergencyAccessController],
    exports: [EmergencyAccessService],
})
export class EmergencyAccessModule { }
