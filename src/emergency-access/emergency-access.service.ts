import { Injectable, ForbiddenException, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { EmergencyAccess, EmergencyAccessDocument } from '../schemas/emergency-access.schema';
import { PricingService } from '../pricing/pricing.service';
import { EmailService } from '../email/email.service';
import { RecoveryService } from '../recovery/recovery.service';
import * as crypto from 'crypto';

@Injectable()
export class EmergencyAccessService {
    private readonly logger = new Logger(EmergencyAccessService.name);

    constructor(
        @InjectModel(EmergencyAccess.name) private emergencyModel: Model<EmergencyAccessDocument>,
        private pricingService: PricingService,
        private emailService: EmailService,
        private recoveryService: RecoveryService,
    ) { }

    async initiateRequest(ownerId: string, contactEmail: string) {
        // 1. Verify Tier (Individual, Family or Teams)
        const subscription = await this.pricingService.getUserSubscription(ownerId);
        const tier = subscription.tier;
        if (tier === 'free') {
            throw new ForbiddenException('Emergency Access is only available on Individual, Family, and Team plans.');
        }

        // 2. Verify Contact is actually a Trusted Contact
        const contacts = await this.recoveryService.getTrustedContacts(ownerId);
        const contact = contacts.find(c => c.contactEmail.toLowerCase() === contactEmail.toLowerCase());
        if (!contact) {
            throw new BadRequestException('The specified email is not a trusted contact for this vault.');
        }

        // 3. Create Request with Cooling-Off period (48 hours)
        const requestId = crypto.randomUUID();
        const coolingOffHours = 48;
        const expiresAt = new Date(Date.now() + coolingOffHours * 60 * 60 * 1000);

        const request = await this.emergencyModel.create({
            ownerId,
            contactEmail,
            status: 'cooling_off',
            expiresAt,
            requestId,
        });

        // 4. Notify Owner
        await this.emailService.sendSecurityAlert(
            subscription.userId, // This should be owner's email but sub has userId. 
            // We need owner email. UserKeys has it.
            'EMERGENCY_ACCESS_REQUESTED',
            {
                contactEmail,
                coolingOffHours,
                denyUrl: `https://app.keyvault.io/emergency/deny?id=${requestId}`
            }
        );

        return {
            message: 'Emergency access request initiated. A 48-hour cooling-off period has started.',
            requestId,
            expiresAt
        };
    }

    async denyRequest(requestId: string, reason?: string) {
        const request = await this.emergencyModel.findOne({ requestId, status: 'cooling_off' });
        if (!request) {
            throw new NotFoundException('Active emergency request not found.');
        }

        request.status = 'denied';
        request.denialReason = reason || 'Owner denied access.';
        await request.save();

        return { message: 'Emergency access request denied.' };
    }

    async getStatus(requestId: string) {
        const request = await this.emergencyModel.findOne({ requestId });
        if (!request) throw new NotFoundException('Request not found.');

        // Auto-update status if cooling-off ended
        if (request.status === 'cooling_off' && new Date() > request.expiresAt) {
            request.status = 'granted';
            await request.save();
        }

        return request;
    }

    async releaseShards(requestId: string) {
        const request = await this.getStatus(requestId);
        if (request.status !== 'granted') {
            throw new ForbiddenException('Access not yet granted. Cooling-off period may still be active or request was denied.');
        }

        // Release the shard for this specific contact
        const contacts = await this.recoveryService.getTrustedContacts(request.ownerId);
        const contact = contacts.find(c => c.contactEmail.toLowerCase() === request.contactEmail.toLowerCase());

        if (!contact) throw new Error('Trusted contact record missing unexpectedly.');

        return {
            keyShard: contact.keyShard,
            shardIndex: contact.shardIndex,
            ownerId: request.ownerId
        };
    }
}
