import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import Stripe from 'stripe';
import { UserSubscription, UserSubscriptionDocument } from '../schemas/user-subscription.schema';

@Injectable()
export class StripeService {
    private stripe: Stripe;
    private readonly logger = new Logger(StripeService.name);

    constructor(
        private configService: ConfigService,
        @InjectModel(UserSubscription.name)
        private subscriptionModel: Model<UserSubscriptionDocument>,
    ) {
        const secretKey = this.configService.get<string>('STRIPE_SECRET_KEY');
        if (!secretKey) {
            throw new Error('STRIPE_SECRET_KEY must be configured');
        }
        this.stripe = new Stripe(secretKey, {
            apiVersion: "2026-01-28.clover", // Use a valid API version
        });
    }

    async createCustomer(userId: string, email: string): Promise<Stripe.Customer> {
        try {
            // 1. Check DB first (Production requirement)
            const sub = await this.subscriptionModel.findOne({ userId }).exec();
            if (sub?.stripeCustomerId) {
                try {
                    const customer = await this.stripe.customers.retrieve(sub.stripeCustomerId);
                    if (!customer.deleted) {
                        return customer as Stripe.Customer;
                    }
                } catch (e) {
                    this.logger.warn(`Stripe customer ${sub.stripeCustomerId} not found in Stripe, will recreate.`);
                }
            }

            // 2. Fallback: Search by email in Stripe (Idempotency)
            const existing = await this.stripe.customers.list({ email, limit: 1 });
            if (existing.data.length > 0) {
                const customer = existing.data[0];
                // Update DB if missing
                await this.subscriptionModel.updateOne(
                    { userId },
                    { $set: { stripeCustomerId: customer.id } },
                    { upsert: true }
                );
                return customer;
            }

            // 3. Create new customer
            const newCustomer = await this.stripe.customers.create({
                email,
                metadata: { userId },
            });

            // 4. Save to DB
            await this.subscriptionModel.updateOne(
                { userId },
                { $set: { stripeCustomerId: newCustomer.id } },
                { upsert: true }
            );

            return newCustomer;
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            this.logger.error(`Failed to manage Stripe customer: ${message}`);
            throw error;
        }
    }

    async createCheckoutSession(
        userId: string,
        email: string,
        priceId: string,
        customerId?: string,
    ): Promise<{ url: string; customerId: string }> {
        try {
            let stripeCustomerId = customerId;
            if (!stripeCustomerId) {
                const customer = await this.createCustomer(userId, email);
                stripeCustomerId = customer.id;
            }

            const session = await this.stripe.checkout.sessions.create({
                customer: stripeCustomerId,
                mode: 'subscription',
                payment_method_types: ['card'],
                line_items: [{ price: priceId, quantity: 1 }],
                success_url: `${this.configService.get<string>('FRONTEND_URL')}/settings?checkout=success`,
                cancel_url: `${this.configService.get<string>('FRONTEND_URL')}/settings?checkout=canceled`,
                metadata: { userId },
                allow_promotion_codes: true,
            });

            if (!session.url) {
                throw new BadRequestException('Stripe did not return a checkout URL');
            }
            if (!stripeCustomerId) {
                throw new BadRequestException('Failed to resolve Stripe customer ID');
            }
            return { url: session.url, customerId: stripeCustomerId };
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            this.logger.error(`Failed to create checkout session: ${message}`);
            throw new BadRequestException('Could not create checkout session');
        }
    }

    async createPortalSession(customerId: string): Promise<{ url: string }> {
        try {
            const session = await this.stripe.billingPortal.sessions.create({
                customer: customerId,
                return_url: `${this.configService.get<string>('FRONTEND_URL')}/settings`,
            });
            if (!session.url) {
                throw new BadRequestException('Stripe did not return a portal URL');
            }
            return { url: session.url };
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            this.logger.error(`Failed to create portal session: ${message}`);
            throw new BadRequestException('Could not create billing portal session');
        }
    }

    constructEvent(payload: string | Buffer, signature: string): Stripe.Event {
        const webhookSecret = this.configService.get<string>('STRIPE_WEBHOOK_SECRET');
        if (!webhookSecret) {
            throw new Error('STRIPE_WEBHOOK_SECRET is not configured');
        }

        try {
            // NOTE: payload must be the raw buffer/string from the request body
            return this.stripe.webhooks.constructEvent(payload, signature, webhookSecret);
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Unknown error';
            this.logger.error(`Webhook signature verification failed: ${message}`);
            throw new BadRequestException(`Webhook Error: ${message}`);
        }
    }
}
