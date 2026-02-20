import { Test, TestingModule } from '@nestjs/testing';
import { SanitizationService } from './sanitization.service';

describe('SanitizationService', () => {
    let service: SanitizationService;

    beforeEach(async () => {
        const module: TestingModule = await Test.createTestingModule({
            providers: [SanitizationService],
        }).compile();

        service = module.get<SanitizationService>(SanitizationService);
    });

    describe('sanitizeInput', () => {
        it('should strip HTML from strings', () => {
            const input = '<script>alert(1)</script>Hello <p>World</p>';
            expect(service.sanitizeInput(input)).toBe('Hello World');
        });

        it('should recursively sanitize objects', () => {
            const input = {
                name: '<b>John</b>',
                meta: {
                    bio: '<iframe src="malicious.com"></iframe>Friendly dev',
                },
                tags: ['<i>safe</i>', 'unsafe <img src=x onerror=alert(1)>'],
            };
            const expected = {
                name: 'John',
                meta: {
                    bio: 'Friendly dev',
                },
                tags: ['safe', 'unsafe '],
            };
            expect(service.sanitizeInput(input)).toEqual(expected);
        });
    });

    describe('sanitizeOutput', () => {
        it('should remove blacklisted fields', () => {
            const input = {
                id: '1',
                email: 'user@example.com',
                password: 'secret_password_hash',
                twoFactorSecret: 'TOTP_SECRET',
                masterPasswordHash: 'PBKDF2_HASH',
                profile: {
                    displayName: 'User',
                    stripeCustomerId: 'cus_123',
                },
            };
            const expected = {
                id: '1',
                email: 'user@example.com',
                profile: {
                    displayName: 'User',
                },
            };
            expect(service.sanitizeOutput(input)).toEqual(expected);
        });

        it('should handle arrays of objects', () => {
            const input = [
                { id: '1', password: 'p1' },
                { id: '2', password: 'p2', email: 'e2' },
            ];
            const expected = [
                { id: '1' },
                { id: '2', email: 'e2' },
            ];
            expect(service.sanitizeOutput(input)).toEqual(expected);
        });

        it('should preserve fields required for client-side decryption (REGRESSION TEST)', () => {
            // Payload from RecoveryController.getMasterPasswordStatus
            const input = {
                hasMasterSetup: true,
                masterPasswordSalt: 'salt_123',
                hasPasskeys: true,
                vaultSalt: 'vs_123',
                wrappedMasterSeed: 'encrypted_seed',
                wrappedMasterSeedIv: 'iv_123'
            };

            // These should NOT be stripped as they are needed for the client to function
            // and are safe (encrypted or public parameters)
            const expected = {
                hasMasterSetup: true,
                masterPasswordSalt: 'salt_123',
                hasPasskeys: true,
                vaultSalt: 'vs_123',
                wrappedMasterSeed: 'encrypted_seed',
                wrappedMasterSeedIv: 'iv_123'
            };

            expect(service.sanitizeOutput(input)).toEqual(expected);
        });

        it('should clean XSS from allowed fields in output (Deep Cleaning)', () => {
            const input = {
                vaultSalt: '<script>alert("xss")</script>safe_salt',
                masterPasswordSalt: 'salt<img src=x onerror=alert(1)>',
            };

            const expected = {
                vaultSalt: 'safe_salt',
                masterPasswordSalt: 'salt',
            };

            expect(service.sanitizeOutput(input)).toEqual(expected);
        });
    });
});
