import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';

@Injectable()
export class PaystackService {
    private readonly logger = new Logger(PaystackService.name);
    private readonly secretKey: string;
    private readonly baseUrl = 'https://api.paystack.co';

    constructor(private configService: ConfigService) {
        const secretKey = this.configService.get<string>('PAYSTACK_SECRET_KEY');
        if (!secretKey) {
            throw new Error('PAYSTACK_SECRET_KEY must be configured');
        }
        this.secretKey = secretKey;
    }

    async initializeTransaction(userId: string, email: string, amountInSubunit: number, planCode?: string, currency?: string) {
        try {
            const response = await fetch(`${this.baseUrl}/transaction/initialize`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${this.secretKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    email,
                    amount: amountInSubunit,
                    currency, // Pass currency to Paystack explicitly
                    plan: planCode,
                    metadata: {
                        userId,
                    },
                    callback_url: `${this.configService.get<string>('FRONTEND_URL')}/settings?gateway=paystack&status=success`,
                }),
            });

            const data = await response.json();

            if (data.status) {
                return { authorization_url: data.data.authorization_url, reference: data.data.reference };
            }
            throw new Error(data.message || 'Paystack initialization returned false status');

        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            this.logger.error(`Paystack initialization failed: ${message}`);
            throw new BadRequestException('Could not initialize Paystack transaction');
        }
    }

    async verifyTransaction(reference: string) {
        try {
            const response = await fetch(`${this.baseUrl}/transaction/verify/${reference}`, {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${this.secretKey}`,
                },
            });
            return await response.json();
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            this.logger.error(`Paystack verification failed: ${message}`);
            throw new BadRequestException('Could not verify Paystack transaction');
        }
    }

    /**
     * Verifies the authenticity of the Paystack webhook signature.
     * @param payloadBody The stringified body of the request
     * @param signature The x-paystack-signature header
     */
    verifyWebhookSignature(payloadBody: string | Buffer, signature: string): boolean {
        if (!this.secretKey || !signature) return false;

        const hash = crypto
            .createHmac('sha512', this.secretKey)
            .update(payloadBody)
            .digest('hex');

        // Prevent timing attacks using crypto.timingSafeEqual
        try {
            return crypto.timingSafeEqual(
                Buffer.from(hash),
                Buffer.from(signature)
            );
        } catch (e) {
            return false;
        }
    }
}
