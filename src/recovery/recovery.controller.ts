// src/recovery/recovery.controller.ts
import { Controller, Post, Get, Body, Param, Query, Req, UseGuards, HttpException, HttpStatus, Logger, UseInterceptors } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { RecoveryService } from './recovery.service';
import { EmailService } from '../email/email.service';
import { APIGuard } from '../security/api.guard';
import { SupabaseAuthGuard, RequestWithUser } from '../security/supabase-auth.guard';
import { Public } from '../decorator/public.decorator';
import { ConfigService } from '@nestjs/config';
import { TwoFactorService } from '../auth/two-factor/two-factor.service';
import { SecurityAudit } from '../audit/security-audit.decorator';
import { AuditInterceptor } from '../audit/audit.interceptor';

@Controller('auth')
@UseGuards(APIGuard, SupabaseAuthGuard)
@UseInterceptors(AuditInterceptor)
export class RecoveryController {
    private readonly logger = new Logger(RecoveryController.name);

    constructor(
        private readonly recoveryService: RecoveryService,
        private readonly emailService: EmailService,
        private readonly configService: ConfigService,
        private readonly twoFactorService: TwoFactorService,
    ) { }

    // ─────────────────────────────────────────────────────────────
    // MASTER PASSWORD SETUP
    // ─────────────────────────────────────────────────────────────

    @Post('setup-master')
    @SecurityAudit({ action: 'MASTER_KEY_SETUP', resourceType: 'Account', severity: 'CRITICAL' })
    async setupMasterKey(
        @Req() req: RequestWithUser,
        @Body() body: {
            recoveryKeyHash: string;
            masterPasswordHash: string;
            masterPasswordSalt: string;
            vaultSalt: string;
            wrappedMasterSeed: string;
            wrappedMasterSeedIv: string;
        },
    ) {
        const { user } = req;

        await this.recoveryService.setupMasterKey({
            userId: user.id,
            email: user.email,
            ...body,
        });

        return { message: 'Master key setup complete' };
    }


    // ─────────────────────────────────────────────────────────────
    // TRUSTED CONTACTS SETUP
    // ─────────────────────────────────────────────────────────────

    @Post('setup-contacts')
    @SecurityAudit({ action: 'TRUSTED_CONTACTS_SETUP', resourceType: 'Recovery', severity: 'WARN' })
    async setupTrustedContacts(
        @Req() req: RequestWithUser,
        @Body() body: { contacts: { email: string; keyShard: string; shardIndex: number }[] },
    ) {
        const { user } = req;

        await this.recoveryService.setupTrustedContacts(user.id, body.contacts.map(contact => ({
            contactEmail: contact.email,
            keyShard: contact.keyShard,
            shardIndex: contact.shardIndex,
        })));

        return { message: 'Trusted contacts configured' };
    }

    // ─────────────────────────────────────────────────────────────
    // RECOVERY VIA RECOVERY KEY + EMAIL OTP
    // ─────────────────────────────────────────────────────────────

    @Post('recover/otp')
    @Public()
    async requestRecoveryOtp(@Body() body: { recoveryKeyHash: string }) {
        // Find user by recovery key hash
        const userKeys = await this.recoveryService['userKeysModel'].findOne({
            recoveryKeyHash: body.recoveryKeyHash,
        });

        if (!userKeys) {
            throw new HttpException('Invalid recovery key', HttpStatus.UNAUTHORIZED);
        }

        // Generate and send OTP
        if (!userKeys.email) {
            throw new HttpException('User email not found', HttpStatus.INTERNAL_SERVER_ERROR);
        }
        const otp = await this.recoveryService.generateOtp(userKeys.userId, 'recovery');
        await this.emailService.sendOtpEmail(userKeys.email, otp);

        return { message: 'OTP sent to registered email' };
    }

    @Post('recover/verify-otp')
    @Public()
    async verifyRecoveryOtp(
        @Body() body: { recoveryKeyHash: string; otp: string },
    ) {
        const userKeys = await this.recoveryService['userKeysModel'].findOne({
            recoveryKeyHash: body.recoveryKeyHash,
        });

        if (!userKeys) {
            throw new HttpException('Invalid recovery key', HttpStatus.UNAUTHORIZED);
        }

        const isValid = await this.recoveryService.verifyOtp(userKeys.userId, 'recovery', body.otp);

        if (!isValid) {
            throw new HttpException('Invalid or expired OTP', HttpStatus.UNAUTHORIZED);
        }

        // Return vault salt for client-side key derivation
        return {
            vaultSalt: userKeys.vaultSalt,
            masterPasswordSalt: userKeys.masterPasswordSalt,
        };
    }

    // ─────────────────────────────────────────────────────────────
    // RECOVERY VIA TRUSTED CONTACTS
    // ─────────────────────────────────────────────────────────────

    @Post('recover/request')
    async requestTrustedContactRecovery(@Req() req: RequestWithUser) {
        const { user } = req;

        // Create recovery request
        const request = await this.recoveryService.createRecoveryRequest(user.id);

        // Get trusted contacts
        const contacts = await this.recoveryService.getTrustedContacts(user.id);

        if (contacts.length !== 3) {
            throw new HttpException('Trusted contacts not configured', HttpStatus.BAD_REQUEST);
        }

        // Send magic links to all contacts
        const isProd = this.configService.get('NODE_ENV') === 'production';
        const baseUrl = isProd
            ? this.configService.get('KEYVAULT_WEB_PROD_URL')
            : this.configService.get('KEYVAULT_WEB_DEV_URL') || 'http://localhost:6252';

        for (const contact of contacts) {
            const token = await this.recoveryService.generateMagicLinkToken(
                user.id,
                contact.contactEmail
            );
            const magicLink = `${baseUrl}/auth/recover/approve/${token}?requestId=${request.requestId}`;
            await this.emailService.sendMagicLinkEmail(contact.contactEmail, magicLink, user.email);
        }

        return {
            message: 'Recovery request created. Magic links sent to trusted contacts.',
            requestId: request.requestId,
        };
    }

    @Get('recover/approve/:token')
    @Public()
    async approveTrustedContactRecovery(
        @Param('token') token: string,
        @Query('requestId') requestId: string,
    ) {
        // Validate magic link
        const contactInfo = await this.recoveryService.validateMagicLinkToken(token);

        if (!contactInfo) {
            throw new HttpException('Invalid or expired magic link', HttpStatus.UNAUTHORIZED);
        }

        // Get the active recovery request for this user
        const requests = await this.recoveryService['recoveryRequestModel'].find({
            userId: contactInfo.userId,
            status: 'pending',
        });

        if (requests.length === 0) {
            throw new HttpException('No active recovery request', HttpStatus.NOT_FOUND);
        }

        const request = requests[0];

        // Approve the shard
        await this.recoveryService.approveShardForRequest(request.requestId, contactInfo.shardIndex);
        await this.recoveryService.markContactApproved(token);

        return {
            message: 'Thank you! Your approval has been recorded.',
            approved: true,
        };
    }

    @Post('verify-master')
    @Throttle({ default: { limit: 10, ttl: 60000 } }) // Limit vault unlock attempts
    async verifyMasterPassword(
        @Req() req: RequestWithUser,
        @Body() body: { masterPasswordHash: string; totpToken?: string },
    ) {
        const { user } = req;
        const isValid = await this.recoveryService.verifyMasterPassword(user.id, body.masterPasswordHash);

        if (!isValid) {
            this.logger.error(`Invalid master password for user ${user.id}`);
            throw new HttpException('Invalid master password', HttpStatus.UNAUTHORIZED);
        }

        const userKeys = await this.recoveryService.getUserKeys(user.id);

        if (!userKeys) {
            throw new HttpException('User keys not found', HttpStatus.NOT_FOUND);
        }

        // 2FA Enforcement
        if (userKeys?.twoFactorEnabled && userKeys.twoFactorSecret) {
            if (!body.totpToken) {
                // Signal to frontend that 2FA is required
                throw new HttpException({
                    status: HttpStatus.FORBIDDEN,
                    error: 'TwoFactorRequired',
                    message: '2FA token required to unlock vault'
                }, HttpStatus.FORBIDDEN);
            }

            const secret = this.twoFactorService.decryptSecret(userKeys.twoFactorSecret);
            const is2FAValid = await this.twoFactorService.verifyToken(body.totpToken, secret, user.id);

            if (!is2FAValid) {
                throw new HttpException('Invalid 2FA token', HttpStatus.UNAUTHORIZED);
            }
        }

        return {
            valid: true,
            wrappedMasterSeed: userKeys.wrappedMasterSeed,
            wrappedMasterSeedIv: userKeys.wrappedMasterSeedIv,
            vaultSalt: userKeys.vaultSalt,
            masterPasswordSalt: userKeys.masterPasswordSalt,
        };
    }

    @Get('vault-salt')
    async getVaultSalt(@Req() req: RequestWithUser) {
        const { user } = req;

        const vaultSalt = await this.recoveryService.getVaultSalt(user.id);

        if (!vaultSalt) {
            throw new HttpException('Vault salt not found', HttpStatus.NOT_FOUND);
        }

        return { vaultSalt };
    }

    @Get('master-status')
    async getMasterPasswordStatus(@Req() req: RequestWithUser) {
        const { user } = req;

        const userKeys = await this.recoveryService.getUserKeys(user.id);

        return {
            hasMasterSetup: !!userKeys,
            masterPasswordSalt: userKeys?.masterPasswordSalt,
            hasPasskeys: (userKeys?.passkeys?.length || 0) > 0,
        };
    }

    @Post('asymmetric-keys')
    async updateAsymmetricKeys(
        @Req() req: RequestWithUser,
        @Body() body: { publicKey: string; encryptedPrivateKey: string; privateKeyIv: string }
    ) {
        const { user } = req;
        await this.recoveryService.updateAsymmetricKeys(user.id, body);
        return { message: 'Asymmetric keys updated' };
    }

    @Get('asymmetric-keys')
    async getAsymmetricKeys(@Req() req: RequestWithUser) {
        const { user } = req;
        const keys = await this.recoveryService.getAsymmetricKeys(user.id);
        if (!keys) {
            throw new HttpException('Asymmetric keys not found', HttpStatus.NOT_FOUND);
        }
        return keys;
    }

    @Get('contacts')
    async getTrustedContacts(@Req() req: RequestWithUser) {
        const { user } = req;

        const contacts = await this.recoveryService.getTrustedContacts(user.id);
        // this.logger.log('Contacts: ' + JSON.stringify(contacts));

        return {
            contacts: contacts.map(c => ({
                email: c.contactEmail,
                shardIndex: c.shardIndex,
                status: c.status
            }))
        };
    }

    @Get('recover/status')
    async checkRecoveryStatus(@Req() req: RequestWithUser) {
        const { user } = req;

        const request = await this.recoveryService['recoveryRequestModel'].findOne({
            userId: user.id,
            status: { $in: ['pending', 'complete'] },
        }).sort({ createdAt: -1 });

        if (!request) {
            return { status: 'no_request' };
        }

        if (request.status === 'complete') {
            // Gather approved shards
            const contacts = await this.recoveryService.getTrustedContacts(user.id);
            const approvedContacts = contacts.filter(c =>
                request.approvedShards.includes(c.shardIndex)
            );

            const shards = approvedContacts.map(c => c.keyShard);
            const userKeys = await this.recoveryService.getUserKeys(user.id);

            if (!userKeys) {
                throw new HttpException('User keys not found', HttpStatus.NOT_FOUND);
            }

            return {
                status: 'complete',
                shards, // Return shards for client-side reconstruction
                vaultSalt: userKeys.vaultSalt,
            };
        }

        return {
            status: 'pending',
            approvedCount: request.approvedShards.length,
            requiredCount: 2,
        };
    }
}
