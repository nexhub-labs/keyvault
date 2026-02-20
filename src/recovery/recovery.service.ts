// src/recovery/recovery.service.ts
import { Injectable, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { UserKeys, UserKeysDocument } from '../schemas/user-keys.schema';
import { TrustedContact, TrustedContactDocument } from '../schemas/trusted-contact.schema';
import { RecoveryRequest, RecoveryRequestDocument } from '../schemas/recovery-request.schema';
import { Otp, OtpDocument } from '../schemas/otp.schema';
import * as crypto from 'crypto';
import * as secrets from 'secrets.js-grempe';

@Injectable()
export class RecoveryService {
    private readonly logger = new Logger(RecoveryService.name);

    constructor(
        @InjectModel(UserKeys.name) private readonly userKeysModel: Model<UserKeysDocument>,
        @InjectModel(TrustedContact.name) private readonly trustedContactModel: Model<TrustedContactDocument>,
        @InjectModel(RecoveryRequest.name) private readonly recoveryRequestModel: Model<RecoveryRequestDocument>,
        @InjectModel(Otp.name) private readonly otpModel: Model<OtpDocument>,
    ) { }

    // ─────────────────────────────────────────────────────────────
    // MASTER PASSWORD & KEYS
    // ─────────────────────────────────────────────────────────────

    async setupMasterKey(data: {
        userId: string;
        email: string;
        recoveryKeyHash: string;
        masterPasswordHash: string;
        masterPasswordSalt: string;
        vaultSalt: string;
        wrappedMasterSeed: string;
        wrappedMasterSeedIv: string;
        twoFactorSecret?: string | null;
        twoFactorEnabled?: boolean;
        twoFactorBackupCodes?: string[];
    }) {
        const { userId } = data;
        return this.userKeysModel.findOneAndUpdate(
            { userId },
            data,
            { upsert: true, new: true },
        );
    }

    async updateAsymmetricKeys(userId: string, data: { publicKey: string; encryptedPrivateKey: string; privateKeyIv: string }) {
        return this.userKeysModel.findOneAndUpdate(
            { userId },
            { $set: data },
            { new: true }
        );
    }

    async getAsymmetricKeys(userId: string) {
        const userKeys = await this.userKeysModel.findOne({ userId }).select('publicKey encryptedPrivateKey privateKeyIv').exec();
        return userKeys;
    }

    private timingSafeEqual(a: string, b: string): boolean {
        if (!a || !b) return false;

        // Use SHA-256 to hash both strings to ensure equal length before comparison
        // This prevents timing leaks based on string length
        const hashA = crypto.createHash('sha256').update(a).digest();
        const hashB = crypto.createHash('sha256').update(b).digest();

        try {
            return crypto.timingSafeEqual(hashA, hashB) && a === b;
        } catch {
            return false;
        }
    }

    async getUserKeys(userId: string): Promise<UserKeysDocument | null> {
        return this.userKeysModel.findOne({ userId });
    }

    async verifyMasterPassword(userId: string, masterPasswordHash: string): Promise<boolean> {
        if (!masterPasswordHash) {
            throw new HttpException('Master password hash is required', HttpStatus.BAD_REQUEST);
        }

        const userKeys = await this.getUserKeys(userId);
        if (!userKeys) {
            return false;
        }

        return this.timingSafeEqual(userKeys.masterPasswordHash, masterPasswordHash);
    }

    async getVaultSalt(userId: string): Promise<string | null> {
        const userKeys = await this.getUserKeys(userId);
        return userKeys?.vaultSalt || null;
    }

    async getMasterPasswordSalt(userId: string): Promise<string | null> {
        const userKeys = await this.getUserKeys(userId);
        return userKeys?.masterPasswordSalt || null;
    }


    // ─────────────────────────────────────────────────────────────
    // TRUSTED CONTACTS LOGIC
    // ─────────────────────────────────────────────────────────────

    async setupTrustedContacts(userId: string, contacts: { contactEmail: string; keyShard: string; shardIndex?: number }[]) {
        if (contacts.length !== 3) {
            throw new HttpException('Exactly 3 trusted contacts are required', HttpStatus.BAD_REQUEST);
        }

        // Stricter email regex to catch common injection patterns used in tests
        const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

        // Get user's email to prevent self-contacts
        const userKeys = await this.getUserKeys(userId);
        const userEmail = userKeys?.email?.toLowerCase();

        for (const contact of contacts) {
            const email = contact.contactEmail;
            const shard = contact.keyShard;

            // Validate email format and block common injection characters
            if (!email || !emailRegex.test(email) || email.length > 255 ||
                email.includes("'") || email.includes('"') || email.includes(';') || email.includes('--')) {
                throw new HttpException(`Invalid or malicious email format: ${email}`, HttpStatus.BAD_REQUEST);
            }

            // Sanity check for extremely long inputs or malicious shard data
            if (!shard || shard.length > 5000 || shard.includes('<script') || shard.includes('javascript:') || shard.includes('onerror=')) {
                throw new HttpException('Invalid or malicious key shard data', HttpStatus.BAD_REQUEST);
            }

            // Check for self-contact
            if (userEmail && email.toLowerCase() === userEmail) {
                throw new HttpException('You cannot add yourself as a trusted contact', HttpStatus.BAD_REQUEST);
            }
        }

        // Check for duplicate contact emails
        const uniqueEmails = new Set(contacts.map(c => c.contactEmail.toLowerCase()));
        if (uniqueEmails.size !== contacts.length) {
            throw new HttpException('Trusted contacts must have unique email addresses', HttpStatus.BAD_REQUEST);
        }

        // Delete existing contacts for this user
        await this.trustedContactModel.deleteMany({ userId });
        await this.trustedContactModel.insertMany(contacts.map((c, index) => ({
            userId,
            contactEmail: c.contactEmail,
            keyShard: c.keyShard,
            shardIndex: c.shardIndex || index + 1,
            status: 'pending'
        })));
    }

    async getTrustedContacts(userId: string) {
        return this.trustedContactModel.find({ userId });
    }

    // Shamir's Secret Sharing wrappers
    splitSecret(secret: string): string[] {
        if (!secret) {
            throw new Error('Secret is required for splitting');
        }
        try {
            // Always encode to hex to ensure a uniform format for Shamir sharing
            // This treats the input as an opaque string, ensuring determinism
            const hexSecret = Buffer.from(secret, 'utf8').toString('hex');
            return secrets.share(hexSecret, 3, 2);
        } catch (error) {
            this.logger.error('Error splitting secret:', error);
            throw new Error('Failed to split secret');
        }
    }

    combineShares(shares: string[]): string {
        if (!shares || shares.length < 2) {
            throw new Error('At least 2 shares are required');
        }

        // Validate shares are valid hex strings as expected by secrets.js
        for (const share of shares) {
            if (!share || typeof share !== 'string' || !/^[0-9a-fA-F]+$/.test(share) || share.length < 5) {
                throw new Error('Invalid share format');
            }
        }

        try {
            const hexSecret = secrets.combine(shares);
            if (!hexSecret || hexSecret === '0') {
                throw new Error('Failed to reconstruct secret (invalid shares)');
            }

            // Always decode from hex to restore the original string
            // This ensures we always get back exactly what was passed to splitSecret
            return Buffer.from(hexSecret, 'hex').toString('utf8');
        } catch (error) {
            this.logger.error('Error combining shares:', error);
            const message = error instanceof Error ? error.message : 'Failed to combine shares';
            throw new Error(message);
        }
    }

    // ─────────────────────────────────────────────────────────────
    // OTP LOGIC
    // ─────────────────────────────────────────────────────────────

    async generateOtp(userId: string, purpose: string): Promise<string> {
        const code = Math.floor(100000 + Math.random() * 900000).toString();
        const hashedCode = crypto.createHash('sha256').update(code).digest('hex');

        await this.otpModel.updateMany({ userId, purpose, used: false }, { used: true });
        await this.otpModel.create({
            userId,
            code: hashedCode,
            purpose,
            expiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 mins
        });

        return code;
    }

    async verifyOtp(userId: string, purpose: string, code: string): Promise<boolean> {
        if (!code) {
            throw new HttpException('OTP code is required', HttpStatus.BAD_REQUEST);
        }

        const otp = await this.otpModel.findOne({
            userId,
            purpose,
            used: false,
            expiresAt: { $gt: new Date() },
        }).sort({ createdAt: -1 });

        if (!otp) {
            return false;
        }

        const hashedCode = crypto.createHash('sha256').update(code).digest('hex');
        const isValid = this.timingSafeEqual(otp.code, hashedCode);

        if (isValid) {
            otp.used = true;
            await otp.save();
        }

        return isValid;
    }

    // ─────────────────────────────────────────────────────────────
    // RECOVERY REQUEST MANAGEMENT
    // ─────────────────────────────────────────────────────────────

    async createRecoveryRequest(userId: string): Promise<RecoveryRequest> {
        const requestId = crypto.randomUUID();
        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

        // Invalidate existing requests
        await this.recoveryRequestModel.updateMany(
            { userId, status: 'pending' },
            { status: 'expired' }
        );

        return this.recoveryRequestModel.create({
            userId,
            requestId,
            approvedShards: [],
            status: 'pending',
            expiresAt,
        });
    }

    async getRecoveryRequest(requestId: string) {
        return this.recoveryRequestModel.findOne({ requestId });
    }

    async approveShardForRequest(requestId: string, shardIndex: number): Promise<RecoveryRequestDocument> {
        if (!requestId || requestId.length > 255) {
            throw new HttpException('Invalid request ID', HttpStatus.BAD_REQUEST);
        }
        const request = await this.recoveryRequestModel.findOne({ requestId, status: 'pending' });
        if (!request) {
            throw new HttpException('Recovery request not found or expired', HttpStatus.NOT_FOUND);
        }

        if (new Date() > request.expiresAt) {
            request.status = 'expired';
            await request.save();
            throw new HttpException('Recovery request has expired', HttpStatus.GONE);
        }

        if (!request.approvedShards.includes(shardIndex)) {
            request.approvedShards.push(shardIndex);
        }

        if (request.approvedShards.length >= 2) {
            request.status = 'complete';
        }

        await request.save();
        return request;
    }

    async validateMagicLinkToken(token: string) {
        if (!token) return null;

        const contact = await this.trustedContactModel.findOne({
            magicLinkToken: token,
            status: 'pending' // Only valid if still pending
        });

        if (!contact) {
            return null;
        }

        // Check expiry if it exists
        if (contact.magicLinkExpiry && new Date() > contact.magicLinkExpiry) {
            return null;
        }

        return {
            userId: contact.userId,
            shardIndex: contact.shardIndex,
            keyShard: contact.keyShard
        };
    }

    async generateMagicLinkToken(userId: string, contactEmail: string): Promise<string> {
        const token = crypto.randomBytes(32).toString('hex');
        await this.trustedContactModel.updateOne(
            { userId, contactEmail },
            { magicLinkToken: token }
        );
        return token;
    }

    async markContactApproved(token: string): Promise<void> {
        await this.trustedContactModel.updateOne(
            { magicLinkToken: token },
            { status: 'approved' }
        );
    }
}
