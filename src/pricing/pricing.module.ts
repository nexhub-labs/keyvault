import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PricingService } from './pricing.service';
import { PricingController } from './pricing.controller';
import { UserSubscription, UserSubscriptionSchema } from '../schemas/user-subscription.schema';
import { WebhookEvent, WebhookEventSchema } from '../schemas/webhook-event.schema';
import { Team, TeamSchema } from '../schemas/team.schema';
import { Family, FamilySchema } from '../schemas/family.schema';
import { StripeService } from './stripe.service';
import { PaystackService } from './paystack.service';
import { ConfigModule } from '@nestjs/config';
import { SupabaseModule } from '../supabase/supabase.module';
import { ExchangeRateService } from './exchange-rate.service';

@Module({
    imports: [
        MongooseModule.forFeature([
            { name: UserSubscription.name, schema: UserSubscriptionSchema },
            { name: WebhookEvent.name, schema: WebhookEventSchema },
            { name: Team.name, schema: TeamSchema },
            { name: Family.name, schema: FamilySchema },
        ]),
        SupabaseModule,
        ConfigModule,
    ],
    controllers: [PricingController],
    providers: [PricingService, StripeService, PaystackService, ExchangeRateService],
    exports: [PricingService],
})
export class PricingModule { }
