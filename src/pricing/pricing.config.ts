/**
 * Pricing Configuration (Backend)
 * Centralized source of truth for all subscription plans and pricing.
 */

import { TierType } from "./pricing.types";

export interface PricingPlan {
    name: string;
    tier: TierType;
    description: string;
    features: string[];
    isPopular?: boolean;
    badge?: string;
    color?: string;
    buttonText: string;
}

export const PRICING_PLANS: PricingPlan[] = [
    {
        name: 'Free',
        tier: 'free',
        description: 'Perfect for personal use and getting started with secure password management.',
        features: [
            'Up to 10 Vault Items',
            'Standard Password Generator',
            'Single Device Access',
            'Zero-Knowledge Encryption',
            'Community Support',
        ],
        buttonText: 'Current Plan',
        isPopular: false,
        badge: 'Personal',
    },
    {
        name: 'Individual',
        tier: 'individual',
        description: 'Advanced security features for power users who need more control and storage.',
        features: [
            'Unlimited Vault Items',
            'Advanced Generator Settings',
            'Multi-device Sync',
            'Authenticator 2FA',
            'Priority Support',
            'Security Health Audit',
        ],
        buttonText: 'Upgrade Now',
        isPopular: true,
        badge: 'Most Popular',
        color: 'brand',
    },
    {
        name: 'Family',
        tier: 'family',
        description: 'Secure your entire household with shared vaults and emergency access.',
        features: [
            'Everything in Individual',
            'Up to 6 Family Members',
            'Shared Family Vaults',
            'Emergency Access',
            'Family Dashboard',
            'Premium Support',
        ],
        buttonText: 'Protect Family',
        isPopular: false,
        badge: 'Family',
        color: 'blue',
    },
    {
        name: 'Teams',
        tier: 'team',
        description: 'Collaborative security for organizations with advanced audit and control.',
        features: [
            'Everything in Family',
            'Shared Team Vaults (PKI)',
            'Unlimited Team Members*',
            'Audit Logs & Compliance',
            'Organization Policies',
            'Dedicated Account Manager',
        ],
        buttonText: 'Contact Sales',
        isPopular: false,
        badge: 'Organization',
        color: 'purple',
    },
];

export const PRICING_VALUES = {
    individual: {
        monthly: { base: 4.99, discount: 20 },
        annual: { base: 59.88, discount: 36 }
    },
    family: {
        monthly: { base: 8.99, discount: 22 },
        annual: { base: 107.88, discount: 38 }
    },
    team: {
        monthly: { base: 16.99, discount: 24 },
        annual: { base: 203.88, discount: 39 }
    },
};

/**
 * Supported localized currencies mapping country codes to symbols and ISO codes.
 */
export const SUPPORTED_LOCAL_CURRENCIES: Record<string, { symbol: string, currency: string, locale: string }> = {
    NG: { symbol: '₦', currency: 'NGN', locale: 'en-NG' },
    GH: { symbol: '₵', currency: 'GHS', locale: 'en-GH' },
    KE: { symbol: 'KSh', currency: 'KES', locale: 'en-KE' },
    ZA: { symbol: 'R', currency: 'ZAR', locale: 'en-ZA' },
};

