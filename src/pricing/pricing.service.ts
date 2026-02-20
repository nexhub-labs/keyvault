import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { UserSubscription, UserSubscriptionDocument } from '../schemas/user-subscription.schema';
import { WebhookEvent, WebhookEventDocument } from '../schemas/webhook-event.schema';
import { Team, TeamDocument } from '../schemas/team.schema';
import { Family, FamilyDocument } from '../schemas/family.schema';
import { StripeService } from './stripe.service';
import { PaystackService } from './paystack.service';
import { ConfigService } from '@nestjs/config';
import { PRICING_PLANS, PRICING_VALUES, SUPPORTED_LOCAL_CURRENCIES } from './pricing.config';
import { TierType, TierLimits } from './pricing.types';
import { ExchangeRateService } from './exchange-rate.service';
import { FREE_TIER_MAX_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH } from '../constants/password';


export interface StripeEventData {
    id: string;
    type: string;
    data: {
        object: Record<string, unknown>; // We'll cast this to specific Stripe types in the handler
    };
}

export interface PaystackEvent {
    event: string;
    data: {
        metadata?: {
            userId?: string;
        };
        customer: {
            customer_code: string;
        };
        subscription?: {
            subscription_code: string;
        };
        plan?: {
            plan_code: string;
        };
        reference: string;
        subscription_code?: string; // For disable event
    };
}

@Injectable()
export class PricingService {
    private readonly logger = new Logger(PricingService.name);

    constructor(
        @InjectModel(UserSubscription.name)
        private subscriptionModel: Model<UserSubscriptionDocument>,
        @InjectModel(WebhookEvent.name)
        private webhookEventModel: Model<WebhookEventDocument>,
        @InjectModel(Team.name)
        private teamModel: Model<TeamDocument>,
        @InjectModel(Family.name)
        private familyModel: Model<FamilyDocument>,
        private stripeService: StripeService,
        private paystackService: PaystackService,
        private configService: ConfigService,
        private exchangeRateService: ExchangeRateService,
    ) { }

    async getPricingConfig() {
        const rates = await this.exchangeRateService.getLatestRates();
        return {
            plans: PRICING_PLANS,
            values: PRICING_VALUES,
            rates,
            supportedCurrencies: SUPPORTED_LOCAL_CURRENCIES,
        };
    }

    async getUserSubscription(userId: string): Promise<UserSubscriptionDocument> {
        let subscription = await this.subscriptionModel.findOne({ userId }).exec();

        // Default to free tier if no subscription found
        if (!subscription) {
            subscription = await this.subscriptionModel.create({
                userId,
                tier: 'free',
                status: 'active',
            });
        }

        return subscription;
    }

    async getUserTier(userId: string): Promise<TierType> {
        const sub = await this.getUserSubscription(userId);
        return sub.tier;
    }

    getTierLimits(tier: TierType): TierLimits {
        switch (tier) {
            case 'individual':
                return { vaultLimit: Infinity, canShare: false, maxFamilySize: 0, maxTeamSize: 0, maxLength: MAX_PASSWORD_LENGTH, canUseSymbols: true };
            case 'family':
                return { vaultLimit: Infinity, canShare: true, maxFamilySize: 6, maxTeamSize: 0, maxLength: MAX_PASSWORD_LENGTH, canUseSymbols: true };
            case 'team':
                return { vaultLimit: Infinity, canShare: true, maxFamilySize: 0, maxTeamSize: Infinity, maxLength: MAX_PASSWORD_LENGTH, canUseSymbols: true };
            case 'free':
            default:
                return { vaultLimit: 10, canShare: false, maxFamilySize: 0, maxTeamSize: 0, maxLength: FREE_TIER_MAX_PASSWORD_LENGTH, canUseSymbols: false };
        }
    }

    getPlanName(tier: TierType): string {
        const plan = PRICING_PLANS.find(p => p.tier === tier);
        return plan ? plan.name : 'Unknown Plan';
    }

    async isLimitReached(userId: string, currentCount: number): Promise<{ reached: boolean; limit: number }> {
        const subscription = await this.getUserSubscription(userId);
        const tier = subscription.tier;
        const limits = this.getTierLimits(tier);

        return {
            reached: currentCount >= limits.vaultLimit,
            limit: limits.vaultLimit,
        };
    }

    // --- Capabilities & PBAC ---

    async canCreateFamily(userId: string): Promise<boolean> {
        const subscription = await this.getUserSubscription(userId);
        const tier = subscription.tier;
        return tier === 'family' || tier === 'team';
    }

    async canCreateTeams(userId: string): Promise<boolean> {
        const subscription = await this.getUserSubscription(userId);
        const tier = subscription.tier;
        return tier === 'team';
    }

    async canCreateProjects(userId: string): Promise<boolean> {
        const subscription = await this.getUserSubscription(userId);
        const tier = subscription.tier;
        return tier !== 'free';
    }

    async canAccess2FA(userId: string): Promise<boolean> {
        const subscription = await this.getUserSubscription(userId);
        const tier = subscription.tier;
        return tier !== 'free';
    }

    async canAccessSecurityHealth(userId: string): Promise<boolean> {
        const subscription = await this.getUserSubscription(userId);
        const tier = subscription.tier;
        return tier !== 'free';
    }

    async getGeneratorLimits(userId: string): Promise<{ maxLength: number; allowSymbols: boolean }> {
        const subscription = await this.getUserSubscription(userId);
        const tier = subscription.tier;
        if (tier === 'free') {
            return { maxLength: FREE_TIER_MAX_PASSWORD_LENGTH, allowSymbols: true };
        }
        return { maxLength: MAX_PASSWORD_LENGTH, allowSymbols: true };
    }

    async isFamilySizeLimitReached(userId: string, currentSize: number): Promise<{ reached: boolean; limit: number }> {
        const subscription = await this.getUserSubscription(userId);
        const tier = subscription.tier;
        const limits = this.getTierLimits(tier);

        return {
            reached: currentSize >= limits.maxFamilySize,
            limit: limits.maxFamilySize,
        };
    }

    async isTeamSizeLimitReached(userId: string, currentSize: number): Promise<{ reached: boolean; limit: number }> {
        const subscription = await this.getUserSubscription(userId);
        const tier = subscription.tier;
        const limits = this.getTierLimits(tier);

        return {
            reached: currentSize >= limits.maxTeamSize,
            limit: limits.maxTeamSize,
        };
    }

    /**
     * Validates if a device is allowed to access the user's account.
     * Enforces single device limit for Free Tier.
     */
    async validateDevice(userId: string, deviceId: string): Promise<void> {
        if (!deviceId) return; // If no device ID provided, we let it pass for now (migration period) or we could block.

        const sub = await this.getUserSubscription(userId);
        const tier = sub.tier;

        if (tier === 'free') {
            if (!sub.lastDeviceId) {
                // First device registration
                sub.lastDeviceId = deviceId;
                await sub.save();
            } else if (sub.lastDeviceId !== deviceId) {
                this.logger.warn(`Device access blocked for User ${userId}. Free tier limited to single device.`);
                throw new BadRequestException('Free tier is limited to a single device. Please upgrade to Individual for multi-device access.');
            }
        } else {
            // Paid tiers: Update last used device but don't block
            if (sub.lastDeviceId !== deviceId) {
                sub.lastDeviceId = deviceId;
                await sub.save();
            }
        }
    }

    /**
     * Handles the logic of revoking access/suspending members when a user downgrades.
     * Industry Standard: Automated Seat Suspension.
     */
    async handleDowngrade(userId: string, newTier: string) {
        if (newTier === 'free' || newTier === 'individual') {
            this.logger.log(`User ${userId} downgraded to ${newTier}. Suspending team and family members.`);

            // Suspend Team members
            await this.teamModel.updateMany(
                { ownerId: userId },
                {
                    $set: {
                        'members.$[elem].status': 'suspended'
                    }
                },
                {
                    arrayFilters: [{ 'elem.role': { $ne: 'OWNER' } }]
                }
            ).exec();

            // Suspend Family members
            await this.familyModel.updateMany(
                { ownerId: userId },
                {
                    $set: {
                        'members.$[elem].status': 'suspended'
                    }
                },
                {
                    arrayFilters: [{ 'elem.role': { $ne: 'OWNER' } }]
                }
            ).exec();
        }
    }

    /**
     * Re-activates suspended members when a user upgrades to a paid tier.
     */
    async handleUpgrade(userId: string) {
        this.logger.log(`User ${userId} upgraded. Re-activating suspended members.`);

        // Re-activate Team members
        await this.teamModel.updateMany(
            { ownerId: userId },
            { $set: { 'members.$[elem].status': 'active' } },
            { arrayFilters: [{ 'elem.status': 'suspended' }] }
        ).exec();

        // Re-activate Family members
        await this.familyModel.updateMany(
            { ownerId: userId },
            { $set: { 'members.$[elem].status': 'active' } },
            { arrayFilters: [{ 'elem.status': 'suspended' }] }
        ).exec();
    }

    // --- Dynamic Mapping Helpers ---

    private getTierFromStripePriceId(priceId: string): TierType {
        const tiers: TierType[] = ['individual', 'family', 'team'];
        const cycles = ['monthly', 'annual'];

        for (const tier of tiers) {
            for (const cycle of cycles) {
                const envKey = `STRIPE_PRICE_ID_${tier.toUpperCase()}_${cycle.toUpperCase()}`;
                if (this.configService.get(envKey) === priceId) {
                    return tier;
                }
            }
        }
        return 'individual'; // Fallback
    }

    private getTierFromPaystackPlanCode(planCode: string): TierType {
        const tiers: TierType[] = ['individual', 'family', 'team'];
        const cycles = ['monthly', 'annual'];

        for (const tier of tiers) {
            for (const cycle of cycles) {
                const envKey = `PAYSTACK_PLAN_${tier.toUpperCase()}_${cycle.toUpperCase()}`;
                if (this.configService.get(envKey) === planCode) {
                    return tier;
                }
            }
        }
        return 'individual'; // Fallback
    }

    // --- Gateway Logic ---

    /**
     * Creates a checkout session using the appropriate gateway based on country.
     * Nigeria (NG), Ghana (GH), Kenya (KE), South Africa (ZA) -> Paystack
     * Rest of World -> Stripe
     */
    async createCheckout(userId: string, email: string, tier: string, cycle: 'monthly' | 'annual', countryCode: string, gateway?: 'stripe' | 'paystack') {
        const selectedGateway = gateway || (countryCode?.toUpperCase() === 'NG' ? 'paystack' : 'stripe');

        if (selectedGateway === 'paystack') {
            return this.createPaystackCheckout(userId, email, tier, cycle, countryCode);
        } else {
            return this.createStripeCheckout(userId, email, tier, cycle);
        }
    }

    private getCurrencyForCountry(countryCode: string) {
        const supported = SUPPORTED_LOCAL_CURRENCIES[countryCode?.toUpperCase()];
        return supported ? supported : SUPPORTED_LOCAL_CURRENCIES['NG']; // Default to NGN/Paystack default
    }

    private async createStripeCheckout(userId: string, email: string, tier: string, cycle: 'monthly' | 'annual') {
        const sub = await this.getUserSubscription(userId);

        // Define Price IDs in .env or a constant map
        const envKey = `STRIPE_PRICE_ID_${tier.toUpperCase()}_${cycle.toUpperCase()}`;
        const priceId = this.configService.get<string>(envKey);

        if (!priceId) {
            throw new BadRequestException(`Price configuration missing for ${tier} (${cycle}) on Stripe`);
        }

        const { url } = await this.stripeService.createCheckoutSession(userId, email, priceId, sub.stripeCustomerId);

        return { url };
    }

    private async createPaystackCheckout(userId: string, email: string, tier: string, cycle: 'monthly' | 'annual', countryCode: string = 'NG') {
        const { currency } = this.getCurrencyForCountry(countryCode);

        // Paystack plans (using Plan Codes from Paystack Dashboard)
        // Note: You should ideally have separate plan codes for different currencies if the amounts differ significantly
        // or check if Paystack handles multi-currency plans automatically (often requires separate plans).
        // For this refactor, we assume the plan code in env might be currency-agnostic or we suffix it.
        const envKey = `PAYSTACK_PLAN_${tier.toUpperCase()}_${cycle.toUpperCase()}_${currency}`;
        let planCode = this.configService.get<string>(envKey);

        // Fallback to default NG plan if specific currency plan not found (migration/compat)
        if (!planCode) {
            const defaultEnvKey = `PAYSTACK_PLAN_${tier.toUpperCase()}_${cycle.toUpperCase()}`;
            planCode = this.configService.get<string>(defaultEnvKey);
        }

        if (!planCode) {
            throw new BadRequestException(`Price configuration missing for ${tier} (${cycle}) for currency ${currency} on Paystack`);
        }

        // Amount in subunit (Kobo for NGN, Pesewas for GHS, Cents for ZAR/KES)
        // If using plans, amount is often overridden by the plan, but initialization requires it.
        // We pass 0 or a nominal amount if the plan dictates the charge.
        const amountInSubunit = 0;

        // We might want to pass currency to initializeTransaction if the service supports it
        const result = await this.paystackService.initializeTransaction(userId, email, amountInSubunit, planCode, currency);
        return { url: result.authorization_url };
    }

    async manageSubscription(userId: string) {
        const sub = await this.getUserSubscription(userId);

        if (sub.gateway === 'stripe' && sub.stripeCustomerId) {
            return this.stripeService.createPortalSession(sub.stripeCustomerId);
        } else if (sub.gateway === 'paystack') {
            // Paystack doesn't have a self-serve portal exactly like Stripe. 
            // We direct them to their Paystack dashboard or a support link.
            return { url: 'https://dashboard.paystack.com/login' };
        }

        throw new BadRequestException('No active subscription found or gateway not supported for portal');
    }

    // --- Idempotency Helpers ---

    /**
     * Attempts to record a webhook event atomically.
     * Returns true if the event was newly created, false if it already exists.
     */
    async logEventAtomically(eventId: string, gateway: 'stripe' | 'paystack'): Promise<boolean> {
        try {
            await this.webhookEventModel.create({
                eventId,
                gateway,
                status: 'processed'
            });
            return true;
        } catch (error) {
            if (error instanceof Error && 'code' in error && (error as { code: number }).code === 11000) {
                this.logger.log(`Event ${eventId} already processed (atomic check).`);
                return false;
            }
            throw error;
        }
    }

    async markEventFailed(eventId: string, gateway: 'stripe' | 'paystack', error: string) {
        await this.webhookEventModel.findOneAndUpdate(
            { eventId },
            { gateway, status: 'failed', error },
            { upsert: true }
        ).exec();
    }

    // --- Webhook Handlers ---

    async handleStripeWebhookSuccess(
        userId: string,
        stripeCustomerId: string,
        stripeSubscriptionId: string,
        priceId: string,
        eventId: string,
        eventTimestamp?: number
    ) {
        // 1. Atomic Idempotency Check
        const isNew = await this.logEventAtomically(eventId, 'stripe');
        if (!isNew) return;

        try {
            // 2. Timestamp Guard (Industry Standard: Synchronization)
            if (eventTimestamp) {
                const sub = await this.subscriptionModel.findOne({ userId }).exec();
                if (sub?.lastSyncedAt && sub.lastSyncedAt.getTime() > eventTimestamp * 1000) {
                    this.logger.warn(`Stripe event ${eventId} is older than current state, skipping DB update.`);
                    return;
                }
            }

            const tier = this.getTierFromStripePriceId(priceId);

            // Handle Plan Transitions (Downgrade or Upgrade)
            const currentSubscription = await this.getUserSubscription(userId);
            const currentTier = currentSubscription.tier;
            if (this.isDowngrade(currentTier, tier)) {
                await this.handleDowngrade(userId, tier);
            } else if (tier !== 'free' && currentTier === 'free') {
                // Upgraded from free to any paid tier
                await this.handleUpgrade(userId);
            }

            await this.subscriptionModel.findOneAndUpdate(
                { userId },
                {
                    stripeCustomerId,
                    stripeSubscriptionId,
                    gateway: 'stripe',
                    status: 'active',
                    tier,
                    lastSyncedAt: eventTimestamp ? new Date(eventTimestamp * 1000) : new Date(),
                },
                { upsert: true }
            );

            this.logger.log(`Updated Stripe subscription (${tier}) for user ${userId} (Event: ${eventId})`);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            await this.markEventFailed(eventId, 'stripe', message);
            throw error;
        }
    }

    async handlePaystackWebhookSuccess(
        userId: string,
        customerCode: string,
        subscriptionCode: string,
        planCode: string,
        reference: string
    ) {
        const isNew = await this.logEventAtomically(reference, 'paystack');
        if (!isNew) return;

        try {
            const tier = this.getTierFromPaystackPlanCode(planCode);

            // Handle Plan Transitions (Downgrade or Upgrade)
            const currentSubscription = await this.getUserSubscription(userId);
            const currentTier = currentSubscription.tier;
            if (this.isDowngrade(currentTier, tier)) {
                await this.handleDowngrade(userId, tier);
            } else if (tier !== 'free' && currentTier === 'free') {
                await this.handleUpgrade(userId);
            }

            await this.subscriptionModel.findOneAndUpdate(
                { userId },
                {
                    paystackCustomerId: customerCode,
                    paystackSubscriptionId: subscriptionCode,
                    gateway: 'paystack',
                    status: 'active',
                    tier,
                    lastSyncedAt: new Date(),
                },
                { upsert: true }
            );

            this.logger.log(`Updated Paystack subscription (${tier}) for user ${userId} (Ref: ${reference})`);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            await this.markEventFailed(reference, 'paystack', message);
            throw error;
        }
    }

    async handleStripeSubscriptionUpdate(
        stripeCustomerId: string,
        stripeSubscriptionId: string,
        priceId: string | null,
        status: string,
        eventId: string
    ) {
        const isNew = await this.logEventAtomically(eventId, 'stripe');
        if (!isNew) return;

        try {
            const sub = await this.subscriptionModel.findOne({ stripeCustomerId }).exec();
            if (!sub) {
                this.logger.warn(`Stripe customer ${stripeCustomerId} not found in DB`);
                return;
            }

            const tier = priceId ? this.getTierFromStripePriceId(priceId) : 'free';
            const isActive = status === 'active' || status === 'trialing';
            const finalTier = isActive ? tier : 'free';

            if (this.isDowngrade(sub.tier, finalTier)) {
                await this.handleDowngrade(sub.userId, finalTier);
            } else if (finalTier !== 'free' && sub.tier === 'free') {
                await this.handleUpgrade(sub.userId);
            }

            sub.tier = finalTier;
            sub.status = status;
            sub.stripeSubscriptionId = stripeSubscriptionId;
            sub.lastSyncedAt = new Date();
            await sub.save();

            this.logger.log(`Stripe subscription updated for ${sub.userId}: ${sub.tier} (${status})`);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            await this.markEventFailed(eventId, 'stripe', message);
            throw error;
        }
    }

    async handlePaystackSubscriptionDisable(customerCode: string, subscriptionCode: string, reference: string) {
        const isNew = await this.logEventAtomically(reference, 'paystack');
        if (!isNew) return;

        try {
            const sub = await this.subscriptionModel.findOne({ paystackCustomerId: customerCode }).exec();
            if (!sub) {
                this.logger.warn(`Paystack customer ${customerCode} not found in DB`);
                return;
            }

            // Paystack disable event means reverting to free
            if (this.isDowngrade(sub.tier, 'free')) {
                await this.handleDowngrade(sub.userId, 'free');
            }

            sub.tier = 'free';
            sub.status = 'disabled';
            sub.lastSyncedAt = new Date();
            await sub.save();

            this.logger.log(`Paystack subscription disabled for ${sub.userId}, reverted to free tier.`);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            await this.markEventFailed(reference, 'paystack', message);
            throw error;
        }
    }

    private isDowngrade(oldTier: string, newTier: string): boolean {
        const weights: Record<string, number> = { free: 0, individual: 1, family: 2, team: 3 };
        return (weights[oldTier] || 0) > (weights[newTier] || 0);
    }
}
