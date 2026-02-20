import { Module, forwardRef } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { TwoFactorModule } from './two-factor/two-factor.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { PricingModule } from '../pricing/pricing.module';
import { RecoveryModule } from '../recovery/recovery.module';
import { JwtStrategy } from './jwt.strategy';
import { PassportModule } from '@nestjs/passport';

@Module({
    imports: [
        SupabaseModule,
        PricingModule,
        RecoveryModule,
        PassportModule,
        TwoFactorModule,
    ],
    controllers: [AuthController],
    providers: [AuthService, JwtStrategy],
    exports: [AuthService],
})
export class AuthModule { }
