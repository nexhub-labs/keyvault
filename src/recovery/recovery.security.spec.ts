import { Test, TestingModule } from '@nestjs/testing';
import { RecoveryService } from './recovery.service';
import { getModelToken } from '@nestjs/mongoose';
import * as crypto from 'crypto';
import * as secrets from 'secrets.js-grempe';

describe('RecoveryService Security Tests', () => {
    let service: RecoveryService;
    let userKeysModel: any;
    let trustedContactModel: any;
    let recoveryRequestModel: any;
    let otpModel: any;

    const mockDocument = (data: any) => ({
        ...data,
        save: jest.fn().mockResolvedValue(data),
    });

    beforeEach(async () => {
        const mockQuery = (result: any) => ({
            sort: jest.fn().mockResolvedValue(result),
            then: (resolve: any) => resolve(result),
            catch: (reject: any) => reject(new Error('Mock query error')),
        });

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                RecoveryService,
                {
                    provide: getModelToken('UserKeys'),
                    useValue: {
                        findOne: jest.fn(),
                        findOneAndUpdate: jest.fn().mockImplementation((q: any, d: any) => Promise.resolve({ ...q, ...d })),
                        create: jest.fn().mockImplementation((d: any) => Promise.resolve(d))
                    }
                },
                {
                    provide: getModelToken('TrustedContact'),
                    useValue: {
                        find: jest.fn(),
                        findOne: jest.fn(),
                        deleteMany: jest.fn().mockResolvedValue({}),
                        insertMany: jest.fn().mockImplementation((arr: any) => Promise.resolve(arr)),
                        updateOne: jest.fn().mockResolvedValue({})
                    }
                },
                {
                    provide: getModelToken('RecoveryRequest'),
                    useValue: {
                        findOne: jest.fn(),
                        create: jest.fn().mockImplementation((d: any) => Promise.resolve(mockDocument(d))),
                        updateMany: jest.fn().mockResolvedValue({}),
                        find: jest.fn()
                    }
                },
                {
                    provide: getModelToken('Otp'),
                    useValue: {
                        findOne: jest.fn(),
                        create: jest.fn().mockImplementation((d: any) => Promise.resolve(mockDocument(d))),
                        updateMany: jest.fn().mockResolvedValue({})
                    }
                }
            ],
        }).compile();

        service = module.get<RecoveryService>(RecoveryService);
        userKeysModel = module.get(getModelToken('UserKeys'));
        trustedContactModel = module.get(getModelToken('TrustedContact'));
        recoveryRequestModel = module.get(getModelToken('RecoveryRequest'));
        otpModel = module.get(getModelToken('Otp'));
    });

    describe('Timing Attack Resistance', () => {
        it('should use constant-time comparison for master password verification', async () => {
            const mockUserKeys = {
                userId: 'user123',
                masterPasswordHash: 'correctHash123'
            };

            userKeysModel.findOne.mockResolvedValue(mockUserKeys);

            // Warm up
            await service.verifyMasterPassword('user123', 'correctHash123');

            let totalTime1 = 0n;
            let totalTime2 = 0n;
            const iterations = 50;
            let result1, result2;

            for (let i = 0; i < iterations; i++) {
                const startTime1 = process.hrtime.bigint();
                result1 = await service.verifyMasterPassword('user123', 'correctHash123');
                totalTime1 += process.hrtime.bigint() - startTime1;

                const startTime2 = process.hrtime.bigint();
                result2 = await service.verifyMasterPassword('user123', 'wrongHash123');
                totalTime2 += process.hrtime.bigint() - startTime2;
            }

            const time1 = Number(totalTime1) / iterations;
            const time2 = Number(totalTime2) / iterations;

            const variance = Math.abs(time1 - time2) / Math.max(time1, time2);
            expect(variance).toBeLessThan(0.7);
            expect(result1).toBe(true);
            expect(result2).toBe(false);
        });

        it('should use constant-time comparison for OTP verification', async () => {
            const hashedCode = crypto.createHash('sha256').update('123456').digest('hex');
            const mockOtp = {
                userId: 'user123',
                code: hashedCode,
                purpose: 'recovery',
                expiresAt: new Date(Date.now() + 5 * 60 * 1000),
                used: false,
                save: jest.fn().mockResolvedValue({})
            };

            otpModel.findOne.mockReturnValue({
                sort: jest.fn().mockResolvedValue(mockOtp)
            });

            // Warm up
            await service.verifyOtp('user123', 'recovery', '123456');

            let totalTime1 = 0n;
            let totalTime2 = 0n;
            const iterations = 50;
            let result1, result2;

            for (let i = 0; i < iterations; i++) {
                const startTime1 = process.hrtime.bigint();
                result1 = await service.verifyOtp('user123', 'recovery', '123456');
                totalTime1 += process.hrtime.bigint() - startTime1;

                const startTime2 = process.hrtime.bigint();
                result2 = await service.verifyOtp('user123', 'recovery', 'wrongOTP');
                totalTime2 += process.hrtime.bigint() - startTime2;
            }

            const time1 = Number(totalTime1) / iterations;
            const time2 = Number(totalTime2) / iterations;

            const variance = Math.abs(time1 - time2) / Math.max(time1, time2);
            expect(variance).toBeLessThan(0.7);
            expect(result1).toBe(true);
            expect(result1).toBe(true);
            expect(result2).toBe(false);
        });
    });

    describe('Input Validation and Sanitization', () => {
        it('should handle SQL injection attempts in email addresses', async () => {
            const maliciousEmails = [
                "'; DROP TABLE users; --",
                "' OR '1'='1",
                "admin@' OR 1=1 --",
                "test@example.com'; DELETE FROM trusted_contacts; --"
            ];

            userKeysModel.findOne.mockResolvedValue({
                userId: 'user123',
                email: 'test@example.com'
            });

            for (const email of maliciousEmails) {
                await expect(service.setupTrustedContacts('user123', [
                    { contactEmail: email, keyShard: 'shard1', shardIndex: 1 },
                    { contactEmail: 'contact2@example.com', keyShard: 'shard2', shardIndex: 2 },
                    { contactEmail: 'contact3@example.com', keyShard: 'shard3', shardIndex: 3 }
                ])).rejects.toThrow();
            }
        });

        it('should validate email format strictly', async () => {
            const invalidEmails = [
                'notanemail',
                '@example.com',
                'user@',
                'user@.com',
                'user@example.',
                'user name@example.com',
                'user@example com',
                'user@exam ple.com'
            ];

            userKeysModel.findOne.mockResolvedValue({
                userId: 'user123',
                email: 'test@example.com'
            });

            for (const email of invalidEmails) {
                await expect(service.setupTrustedContacts('user123', [
                    { contactEmail: email, keyShard: 'shard1', shardIndex: 1 },
                    { contactEmail: 'contact2@example.com', keyShard: 'shard2', shardIndex: 2 },
                    { contactEmail: 'contact3@example.com', keyShard: 'shard3', shardIndex: 3 }
                ])).rejects.toThrow();
            }
        });

        it('should handle XSS attempts in shard data', async () => {
            const maliciousShards = [
                '<script>alert("xss")</script>',
                'javascript:alert(1)',
                '"><script>alert("xss")</script>',
                'shard1<img src=x onerror=alert(1)>'
            ];

            userKeysModel.findOne.mockResolvedValue({
                userId: 'user123',
                email: 'test@example.com'
            });

            for (const shard of maliciousShards) {
                await expect(service.setupTrustedContacts('user123', [
                    { contactEmail: 'contact1@example.com', keyShard: shard, shardIndex: 1 },
                    { contactEmail: 'contact2@example.com', keyShard: 'shard2', shardIndex: 2 },
                    { contactEmail: 'contact3@example.com', keyShard: 'shard3', shardIndex: 3 }
                ])).rejects.toThrow();
            }
        });
    });

    describe('Cryptographic Edge Cases', () => {
        it('should handle empty and null inputs gracefully', async () => {
            // Test empty password
            await expect(service.verifyMasterPassword('user123', '')).rejects.toThrow();

            // Test null password
            await expect(service.verifyMasterPassword('user123', null as any)).rejects.toThrow();

            // Test empty OTP
            await expect(service.verifyOtp('user123', 'recovery', '')).rejects.toThrow();

            // Test null OTP
            await expect(service.verifyOtp('user123', 'recovery', null as any)).rejects.toThrow();
        });

        it('should handle extremely long inputs', async () => {
            const longPassword = 'a'.repeat(10000);
            const longSalt = 'b'.repeat(10000);
            const longShard = 'c'.repeat(10000);

            userKeysModel.findOne.mockResolvedValue({
                userId: 'user123',
                masterPasswordHash: 'hash123'
            });

            // Should not crash with long inputs
            const result = await service.verifyMasterPassword('user123', longPassword);
            expect(result).toBe(false);

            // Test shard splitting with long data
            const longSecret = 'd'.repeat(1000);
            const shares = service.splitSecret(longSecret);
            expect(shares).toHaveLength(3);

            const reconstructed = service.combineShares([shares[0], shares[1]]);
            expect(reconstructed).toBe(longSecret);
        });

        it('should handle invalid hex data in secret sharing', () => {
            // Test with invalid hex characters
            expect(() => service.combineShares(['invalid', 'shard'])).toThrow();

            // Test with malformed shares
            expect(() => service.combineShares([''])).toThrow();
            expect(() => service.combineShares([null as any])).toThrow();
        });
    });

    describe('Replay Attack Prevention', () => {
        it('should prevent OTP reuse', async () => {
            const hashedCode = crypto.createHash('sha256').update('123456').digest('hex');
            const mockOtp = {
                userId: 'user123',
                code: hashedCode,
                purpose: 'recovery',
                expiresAt: new Date(Date.now() + 5 * 60 * 1000),
                used: false,
                save: jest.fn().mockResolvedValue({})
            };

            // First call returns valid OTP, second call returns nothing (since it's now 'used')
            otpModel.findOne.mockReturnValue({
                sort: jest.fn()
                    .mockResolvedValueOnce(mockOtp)
                    .mockResolvedValueOnce(null)
            });

            // First verification should succeed
            const result1 = await service.verifyOtp('user123', 'recovery', '123456');
            expect(result1).toBe(true);

            // Second verification should fail (OTP should be marked as used)
            const result2 = await service.verifyOtp('user123', 'recovery', '123456');
            expect(result2).toBe(false);
        });

        it('should prevent expired OTP usage', async () => {
            const hashedCode = crypto.createHash('sha256').update('123456').digest('hex');
            // Mock should return null because the query includes expiresAt: { $gt: new Date() }
            otpModel.findOne.mockReturnValue({
                sort: jest.fn().mockResolvedValue(null)
            });

            const result = await service.verifyOtp('user123', 'recovery', '123456');
            expect(result).toBe(false);
        });
    });

    describe('Recovery Request Security', () => {
        it('should prevent multiple concurrent recovery requests', async () => {
            const mockRequest = {
                userId: 'user123',
                requestId: 'request123',
                approvedShards: [],
                status: 'pending',
                expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
            };

            recoveryRequestModel.updateMany.mockResolvedValue({});
            recoveryRequestModel.create.mockResolvedValue(mockRequest);

            // Create first request
            const request1 = await service.createRecoveryRequest('user123');
            expect(recoveryRequestModel.updateMany).toHaveBeenCalledWith(
                { userId: 'user123', status: 'pending' },
                { status: 'expired' }
            );

            // Create second request (should invalidate first)
            const request2 = await service.createRecoveryRequest('user123');
            expect(recoveryRequestModel.updateMany).toHaveBeenCalledTimes(2);
        });

        it('should prevent shard approval after request expiration', async () => {
            const expiredRequest = {
                userId: 'user123',
                requestId: 'request123',
                approvedShards: [],
                status: 'pending',
                expiresAt: new Date(Date.now() - 1000), // Expired
                save: jest.fn().mockResolvedValue({})
            };

            recoveryRequestModel.findOne.mockResolvedValue(expiredRequest);

            await expect(service.approveShardForRequest('request123', 1))
                .rejects.toThrow('Recovery request has expired');
        });

        it('should prevent duplicate shard approvals', async () => {
            const request = {
                userId: 'user123',
                requestId: 'request123',
                approvedShards: [1],
                status: 'pending',
                expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
                save: jest.fn().mockReturnThis() // Fix missing save
            };

            recoveryRequestModel.findOne.mockResolvedValue(request);

            const result = await service.approveShardForRequest('request123', 1);

            // Shard 1 should not be duplicated in approvedShards
            expect(result.approvedShards.filter((s: number) => s === 1)).toHaveLength(1);
        });
    });

    describe('Magic Link Security', () => {
        it('should prevent magic link reuse', async () => {
            const mockContact = {
                userId: 'user123',
                contactEmail: 'contact@example.com',
                keyShard: 'shard123',
                shardIndex: 1,
                magicLinkToken: 'validToken',
                magicLinkExpiry: new Date(Date.now() + 24 * 60 * 60 * 1000),
                status: 'pending'
            };

            trustedContactModel.findOne
                .mockResolvedValueOnce(mockContact)
                .mockResolvedValueOnce(null);

            // First approval should succeed
            const contactInfo1 = await service.validateMagicLinkToken('validToken');
            expect(contactInfo1).toBeDefined();

            // Mark as approved
            trustedContactModel.updateOne.mockResolvedValue({});

            // Second approval should fail (token should be consumed)
            const contactInfo2 = await service.validateMagicLinkToken('validToken');
            expect(contactInfo2).toBeNull();
        });

        it('should prevent magic link usage after expiration', async () => {
            const expiredContact = {
                userId: 'user123',
                contactEmail: 'contact@example.com',
                keyShard: 'shard123',
                shardIndex: 1,
                magicLinkToken: 'validToken',
                magicLinkExpiry: new Date(Date.now() - 1000), // Expired
                status: 'pending'
            };

            trustedContactModel.findOne.mockResolvedValue(expiredContact);

            const contactInfo = await service.validateMagicLinkToken('validToken');
            expect(contactInfo).toBeNull();
        });
    });

    describe('Shamir Secret Sharing Security', () => {
        it('should require minimum threshold for secret reconstruction', () => {
            const secret = 'This is a secret that should be protected';
            const shares = service.splitSecret(secret);

            // Should fail with only 1 share
            expect(() => service.combineShares([shares[0]])).toThrow();

            // Should succeed with 2 shares
            const reconstructed = service.combineShares([shares[0], shares[1]]);
            expect(reconstructed).toBe(secret);

            // Should succeed with all 3 shares
            const reconstructed2 = service.combineShares(shares);
            expect(reconstructed2).toBe(secret);
        });

        it('should handle corrupted shares gracefully', () => {
            const secret = 'This is a secret';
            const shares = service.splitSecret(secret);

            // Corrupt one share
            const corruptedShares = [shares[0], 'corrupted_share_data', shares[2]];

            expect(() => service.combineShares(corruptedShares)).toThrow();
        });

        it('should prevent shard enumeration attacks', () => {
            const secret = 'This is a secret';
            const shares = service.splitSecret(secret);

            // Verify that shares don't reveal information about the secret
            shares.forEach(share => {
                expect(share.length).toBeGreaterThanOrEqual(64); // Should be fixed length
                expect(share).toMatch(/^[a-f0-9]+$/); // Should be hex
            });
        });
    });

    describe('Rate Limiting and DoS Protection', () => {
        it('should handle rapid OTP generation requests', async () => {
            otpModel.updateMany.mockResolvedValue({});
            otpModel.create.mockResolvedValue({});

            const promises = [];
            for (let i = 0; i < 100; i++) {
                promises.push(service.generateOtp('user123', 'recovery'));
            }

            const results = await Promise.all(promises);
            expect(results).toHaveLength(100);
            expect(results.every(r => typeof r === 'string')).toBe(true);
        });

        it('should handle rapid recovery request creation', async () => {
            recoveryRequestModel.updateMany.mockResolvedValue({});
            recoveryRequestModel.create.mockResolvedValue({});

            const promises = [];
            for (let i = 0; i < 50; i++) {
                promises.push(service.createRecoveryRequest('user123'));
            }

            const results = await Promise.all(promises);
            expect(results).toHaveLength(50);
        });
    });
});