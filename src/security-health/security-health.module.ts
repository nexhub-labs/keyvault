import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SecurityHealthController } from './security-health.controller';
import { SecurityHealthService } from './security-health.service';
import { KeyVault, KeyVaultSchema } from '../schemas/keyvault.schema';
import { PricingModule } from '../pricing/pricing.module';
import { AuthModule } from '../auth/auth.module';

@Module({
    imports: [
        MongooseModule.forFeature([{ name: KeyVault.name, schema: KeyVaultSchema }]),
        PricingModule,
        AuthModule,
    ],
    controllers: [SecurityHealthController],
    providers: [SecurityHealthService],
})
export class SecurityHealthModule { }
