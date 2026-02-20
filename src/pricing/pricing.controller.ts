import { Controller, Post, Body, Req, Headers, BadRequestException, Get, UseGuards, RawBodyRequest, ForbiddenException, Logger } from '@nestjs/common';
import { PricingService } from './pricing.service';
import { StripeService } from './stripe.service';
import { PaystackService } from './paystack.service';
import { SupabaseAuthGuard } from '../security/supabase-auth.guard';
import { Request } from 'express';
import { User as UserType } from '@supabase/supabase-js';
import { User } from '../decorator/user.decorator';
import { Public } from '../decorator/public.decorator';
import { PaystackEvent } from './pricing.service';
import Stripe from 'stripe';

@Controller('pricing')
export class PricingController {
    private readonly logger = new Logger(PricingController.name);
    constructor(
        private readonly pricingService: PricingService,
        private readonly stripeService: StripeService,
        private readonly paystackService: PaystackService,
    ) { }

    @Public()
    @Get('config')
    async getConfig() {
        return this.pricingService.getPricingConfig();
    }

    @UseGuards(SupabaseAuthGuard)
    @Get('limits')
    async getLimits(@User() user: UserType) {
        const subscription = await this.pricingService.getUserSubscription(user.id);
        const tier = subscription.tier;
        const limits = this.pricingService.getTierLimits(tier);
        return { ...limits, tier, currentUsage: 0 }; // Usage should ideally come from AppService count
    }

    @UseGuards(SupabaseAuthGuard)
    @Post('checkout')
    async createCheckout(
        @User() user: UserType,
        @Body() body: { tier: string; cycle: 'monthly' | 'annual'; countryCode: string; gateway?: 'stripe' | 'paystack' }
    ) {
        if (!body.tier || !body.cycle || !body.countryCode) {
            throw new BadRequestException('Missing required fields: tier, cycle, countryCode');
        }
        if (!user.email) {
            throw new BadRequestException('User email is required for checkout');
        }
        return this.pricingService.createCheckout(user.id, user.email, body.tier, body.cycle, body.countryCode, body.gateway);
    }

    @UseGuards(SupabaseAuthGuard)
    @Post('portal')
    async createPortal(@User() user: UserType) {
        return this.pricingService.manageSubscription(user.id);
    }

    // --- Webhooks ---
    @Public()
    @Post('webhook/stripe')
    async handleStripeWebhook(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') signature: string) {
        if (!signature) throw new BadRequestException('Missing Stripe signature');

        if (!req.rawBody) throw new BadRequestException('Missing raw body');

        try {
            const event = this.stripeService.constructEvent(req.rawBody, signature);

            // Acknowledge receipt immediately
            this.processStripeEventAsync(event).catch(err =>
                this.logger.error(`Stripe Webhook Async Error: ${err.message}`)
            );

            return { received: true };
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Unknown error';
            this.logger.error(`Webhook Verification Failed: ${message}`);
            throw new ForbiddenException('Webhook verification failed.');
        }
    }

    private async processStripeEventAsync(event: Stripe.Event) {
        if (event.type === 'checkout.session.completed') {
            const session = event.data.object as Stripe.Checkout.Session;
            const userId = session.metadata?.userId;

            if (userId) {
                const priceId = session.line_items?.data[0]?.price?.id;
                if (!priceId) {
                    this.logger.warn(`Stripe checkout session ${event.id} missing price ID, skipping.`);
                    return;
                }
                await this.pricingService.handleStripeWebhookSuccess(
                    userId,
                    String(session.customer),
                    String(session.subscription),
                    priceId,
                    event.id
                );
            }
        } else if (event.type === 'customer.subscription.updated') {
            const subscription = event.data.object as Stripe.Subscription;
            const priceId = subscription.items.data[0].price.id;
            await this.pricingService.handleStripeSubscriptionUpdate(
                String(subscription.customer),
                subscription.id,
                priceId,
                subscription.status,
                event.id
            );
        } else if (event.type === 'customer.subscription.deleted') {
            const subscription = event.data.object as Stripe.Subscription;
            await this.pricingService.handleStripeSubscriptionUpdate(
                String(subscription.customer),
                subscription.id,
                null, // No price = free
                'canceled',
                event.id
            );
        }
    }

    @Public()
    @Post('webhook/paystack')
    async handlePaystackWebhook(@Req() req: RawBodyRequest<Request>, @Headers('x-paystack-signature') signature: string) {
        if (!signature) throw new BadRequestException('Missing Paystack signature');
        if (!req.rawBody) throw new BadRequestException('Missing raw body');

        const isValid = this.paystackService.verifyWebhookSignature(req.rawBody as Buffer, signature);
        if (!isValid) throw new ForbiddenException('Invalid Paystack signature');

        const event = req.body;

        // Acknowledge receipt immediately
        this.processPaystackEventAsync(event).catch(err =>
            this.logger.error(`Paystack Webhook Async Error: ${err.message}`)
        );

        return { status: 'success' };
    }

    private async processPaystackEventAsync(event: PaystackEvent) {
        if (event.event === 'charge.success') {
            const userId = event.data.metadata?.userId;
            const subscriptionCode = event.data.subscription?.subscription_code;
            const planCode = event.data.plan?.plan_code;
            if (userId) {
                if (!subscriptionCode || !planCode) {
                    this.logger.warn(`Paystack charge.success missing subscription/plan code for user ${userId}, skipping.`);
                    return;
                }
                await this.pricingService.handlePaystackWebhookSuccess(
                    userId,
                    event.data.customer.customer_code,
                    subscriptionCode,
                    planCode,
                    event.data.reference
                );
            }
        } else if (event.event === 'subscription.disable') {
            const customerCode = event.data.customer.customer_code;
            const subscriptionCode = event.data.subscription_code ?? event.data.subscription?.subscription_code;
            if (!subscriptionCode) {
                this.logger.warn(`Paystack subscription.disable missing subscription code for customer ${customerCode}, skipping.`);
                return;
            }
            await this.pricingService.handlePaystackSubscriptionDisable(
                customerCode,
                subscriptionCode,
                event.data.reference ?? `disable_${Date.now()}`
            );
        }
    }
}
