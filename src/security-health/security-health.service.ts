import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { KeyVault, KeyVaultDocument } from '../schemas/keyvault.schema';
import { AuthService } from '../auth/auth.service';
import { PricingService } from '../pricing/pricing.service';

export interface SecurityHealthReport {
    score: number;
    issues: SecurityIssue[];
    stats: {
        totalItems: number;
        mfaEnabled: boolean;
        oldestItemAgeDays: number;
        plan?: string;
    };
}

export interface SecurityIssue {
    severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
    code: string;
    message: string;
    remediation: string;
}

@Injectable()
export class SecurityHealthService {
    private readonly logger = new Logger(SecurityHealthService.name);

    constructor(
        @InjectModel(KeyVault.name) private keyVaultModel: Model<KeyVaultDocument>,
        private authService: AuthService,
        private pricingService: PricingService,
    ) { }

    async generateReport(userId: string): Promise<SecurityHealthReport> {
        const issues: SecurityIssue[] = [];
        let score = 100;

        // 0. Get User Plan context
        const subscription = await this.pricingService.getUserSubscription(userId);
        const tier = subscription.tier;

        // 1. Check Use of 2FA (Critical)
        const is2FAEnabled = await this.authService.is2FAEnabled(userId);
        if (!is2FAEnabled) {
            score -= 30; // Major penalty
            issues.push({
                severity: 'CRITICAL',
                code: 'NO_MFA',
                message: 'Two-Factor Authentication is disabled.',
                remediation: 'Enable 2FA in Account Settings immediately.',
            });
        }

        // 2. Vault Stats (Stagnant Passwords)
        const items = await this.keyVaultModel.find({ userId }).select('createdAt updatedAt').exec();
        const totalItems = items.length;

        // Calculate age of items
        const oneYearAgo = new Date();
        oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);

        let staleItems = 0;
        let oldestItemTimestamp = new Date().getTime();

        for (const item of items) {
            // Mongoose timestamps can be Date objects or strings depending on configuration
            const updatedAt = item['updatedAt'] || item['createdAt'];
            const lastUpdated = new Date(updatedAt as string | number | Date).getTime();

            if (lastUpdated < oldestItemTimestamp) {
                oldestItemTimestamp = lastUpdated;
            }
            if (lastUpdated < oneYearAgo.getTime()) {
                staleItems++;
            }
        }

        const oldestItemAgeDays = Math.floor((new Date().getTime() - oldestItemTimestamp) / (1000 * 60 * 60 * 24));

        if (staleItems > 0) {
            score -= 10;
            issues.push({
                severity: 'MEDIUM',
                code: 'STALE_ITEMS',
                message: `${staleItems} items haven't been updated in over a year.`,
                remediation: 'Review and rotate old passwords.',
            });
        }

        if (totalItems === 0) {
            issues.push({
                severity: 'LOW',
                code: 'EMPTY_VAULT',
                message: 'Your vault is empty.',
                remediation: 'Start adding your passwords.',
            });
        }

        // zero floor
        if (score < 0) score = 0;

        return {
            score,
            issues,
            stats: {
                totalItems,
                mfaEnabled: is2FAEnabled,
                oldestItemAgeDays: totalItems > 0 ? oldestItemAgeDays : 0,
                plan: this.pricingService.getPlanName(tier),
            },
        };
    }
}
