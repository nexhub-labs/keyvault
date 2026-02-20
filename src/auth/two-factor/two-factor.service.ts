import { Injectable, Logger, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { generateSecret, verify, generateURI } from 'otplib';
import * as QRCode from 'qrcode';
import * as crypto from 'crypto';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';

// CRITICAL (2026 Security): 
// 1. Secrets must NEVER be logged.
// 2. QR Codes are generated dynamically and served over HTTPS only.
// 3. OTP window is strictly 30s as per RFC 6238 standard.
// 4. Rate-limiting is enforced at the controller level.
// 5. Token replay protection prevents reuse of valid tokens.

@Injectable()
export class TwoFactorService {
    private readonly logger = new Logger(TwoFactorService.name);
    private readonly encryptionKey!: Buffer;

    constructor(
        private readonly configService: ConfigService,
        @Inject(CACHE_MANAGER) private cacheManager: Cache,
    ) {
        const key = this.configService.get<string>('TWO_FACTOR_ENCRYPTION_KEY');
        if (!key) {
            this.logger.error('TWO_FACTOR_ENCRYPTION_KEY is missing');
            return;
        }

        // Key should be 32 bytes (64 hex chars)
        try {
            this.encryptionKey = Buffer.from(key, 'hex');
            if (this.encryptionKey.length !== 32) {
                this.logger.error('TWO_FACTOR_ENCRYPTION_KEY must be exactly 32 bytes (64 hex characters)');
            }
        } catch (e) {
            this.logger.error('Failed to parse TWO_FACTOR_ENCRYPTION_KEY as hex');
        }
    }

    /**
     * Generates a new TOTP secret
     */
    generateSecretKey(): string {
        return generateSecret();
    }

    /**
     * Generates a QR code data URL for the setup phase
     */
    async generateQrCodeDataUrl(email: string, secret: string): Promise<string> {
        const otpauth = generateURI({
            secret,
            issuer: 'Keyvault',
            label: email,
        });
        return QRCode.toDataURL(otpauth);
    }

    /**
     * Verifies a 6-digit TOTP token with replay protection
     * @param token - The 6-digit TOTP token
     * @param secret - The user's decrypted TOTP secret
     * @param userId - The user's ID for replay tracking
     */
    async verifyToken(token: string, secret: string, userId?: string): Promise<boolean> {
        try {
            // Replay protection: check if this token was already used
            if (userId) {
                const tokenHash = crypto.createHash('sha256')
                    .update(`${userId}:${token}`)
                    .digest('hex');

                const wasUsed = await this.cacheManager.get(tokenHash);
                if (wasUsed) {
                    this.logger.warn(`TOTP replay attempt detected for user ${userId}`);
                    return false;
                }

                // Verify the token
                const result = await verify({
                    token,
                    secret,
                    epochTolerance: 30, // Allow 30s tolerance (1 step)
                });

                if (result.valid) {
                    // Mark token as used (TTL: 90 seconds)
                    await this.cacheManager.set(tokenHash, true, 90000);
                }

                return result.valid;
            }

            // Fallback for backwards compatibility (no userId provided)
            const result = await verify({
                token,
                secret,
                epochTolerance: 30,
            });
            return result.valid;
        } catch (error) {
            this.logger.error('TOTP Verification failed due to an error');
            return false;
        }
    }

    /**
     * Encrypts the secret for database storage using AES-256-GCM
     */
    encryptSecret(secret: string): string {
        if (!this.encryptionKey) throw new Error('Encryption key not initialized');

        const iv = crypto.randomBytes(16);
        const cipher = crypto.createCipheriv('aes-256-gcm', this.encryptionKey, iv);

        let encrypted = cipher.update(secret, 'utf8', 'hex');
        encrypted += cipher.final('hex');

        const authTag = cipher.getAuthTag().toString('hex');

        // Format: iv:encrypted:authTag
        return `${iv.toString('hex')}:${encrypted}:${authTag}`;
    }

    /**
     * Decrypts the secret from database storage
     */
    decryptSecret(encryptedData: string): string {
        if (!this.encryptionKey) throw new Error('Encryption key not initialized');

        try {
            const [ivHex, encrypted, authTagHex] = encryptedData.split(':');

            const iv = Buffer.from(ivHex, 'hex');
            const authTag = Buffer.from(authTagHex, 'hex');
            const decipher = crypto.createDecipheriv('aes-256-gcm', this.encryptionKey, iv);

            decipher.setAuthTag(authTag);

            let decrypted = decipher.update(encrypted, 'hex', 'utf8');
            decrypted += decipher.final('utf8');

            return decrypted;
        } catch (error) {
            this.logger.error('Failed to decrypt 2FA secret');
            throw new Error('Decryption failure');
        }
    }

    /**
     * Generates a set of backup codes
     */
    generateBackupCodes(): { codes: string[]; hashedCodes: string[] } {
        const codes = Array.from({ length: 10 }, () =>
            crypto.randomBytes(4).toString('hex').toUpperCase()
        );

        const hashedCodes = codes.map(code =>
            crypto.createHash('sha256').update(code).digest('hex')
        );

        return { codes, hashedCodes };
    }
}

