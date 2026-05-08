import { forwardRef, Global, Module } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import { RecoveryController } from "./recovery.controller";
import { RecoveryService } from "./recovery.service";
import { UserKeys, UserKeysSchema } from "../schemas/user-keys.schema";
import {
  RecoveryRequest,
  RecoveryRequestSchema,
} from "../schemas/recovery-request.schema";
import {
  TrustedContact,
  TrustedContactSchema,
} from "../schemas/trusted-contact.schema";
import { Otp, OtpSchema } from "../schemas/otp.schema";
import { EmailModule } from "../email/email.module";
import { SupabaseModule } from "../supabase/supabase.module";
import { PricingModule } from "../pricing/pricing.module";
import { TwoFactorModule } from "../auth/two-factor/two-factor.module";
import { AuthModule } from "../auth/auth.module";

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: UserKeys.name, schema: UserKeysSchema },
      { name: RecoveryRequest.name, schema: RecoveryRequestSchema },
      { name: TrustedContact.name, schema: TrustedContactSchema },
      { name: Otp.name, schema: OtpSchema },
    ]),
    EmailModule,
    SupabaseModule,
    PricingModule,
    TwoFactorModule,
    forwardRef(() => AuthModule),
  ],
  controllers: [RecoveryController],
  providers: [RecoveryService],
  exports: [RecoveryService],
})
export class RecoveryModule {}
