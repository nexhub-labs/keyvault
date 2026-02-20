import { Test, TestingModule } from '@nestjs/testing';
import { RecoveryService } from './recovery.service';
import { UserKeys, UserKeysDocument } from '../schemas/user-keys.schema';
import { TrustedContact, TrustedContactDocument } from '../schemas/trusted-contact.schema';
import { RecoveryRequest, RecoveryRequestDocument } from '../schemas/recovery-request.schema';
import { Otp, OtpDocument } from '../schemas/otp.schema';
import { getModelToken } from '@nestjs/mongoose';
import * as crypto from 'crypto';
import * as secrets from 'secrets.js-grempe';

describe('RecoveryService', () => {
    let service: RecoveryService;
    let userKeysModel: any;
    let trustedContactModel: any;
    let recoveryRequestModel: any;
    let otpModel: any;

    const mockUserKeys = {
        userId: 'user123',
        email: 'test@example.com',
        recoveryKeyHash: 'hash123',
        masterPasswordHash: 'mph123',
        masterPasswordSalt: 'salt123',
        vaultSalt: 'vaultSalt123',
        wrappedMasterSeed: 'wrappedSeed123',
        wrappedMasterSeedIv: 'iv123'
    };

    const mockTrustedContact = {
        userId: 'user123',
        contactEmail: 'contact@example.com',
        keyShard: 'shard123',
        shardIndex: 1,
        status: 'pending'
    };

    const mockRecoveryRequest = {
        userId: 'user123',
        requestId: 'request123',
        approvedShards: [],
        status: 'pending',
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
    };

    const mockOtp = {
        userId: 'user123',
        code: 'hashedCode123',
        purpose: 'recovery',
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        used: false
    };

    beforeEach(async () => {
        const module: TestingModule = await Test.createTestingModule({
            providers: [
                RecoveryService,
                {
                    provide: getModelToken(UserKeys.name),
                    useValue: {
                        findOne: jest.fn(),
                        findOneAndUpdate: jest.fn(),
                        create: jest.fn()
                    }
                },
                {
                    provide: getModelToken(TrustedContact.name),
                    useValue: {
                        find: jest.fn(),
                        findOne: jest.fn(),
                        deleteMany: jest.fn(),
                        insertMany: jest.fn(),
                        updateOne: jest.fn()
                    }
                },
                {
                    provide: getModelToken(RecoveryRequest.name),
                    useValue: {
                        findOne: jest.fn().mockReturnValue({
                            sort: jest.fn().mockResolvedValue(null)
                        }),
                        create: jest.fn().mockImplementation((d: any) => Promise.resolve({ ...d, save: jest.fn().mockResolvedValue(d) })),
                        updateMany: jest.fn().mockResolvedValue({}),
                        find: jest.fn()
                    }
                },
                {
                    provide: getModelToken(Otp.name),
                    useValue: {
                        findOne: jest.fn().mockReturnValue({
                            sort: jest.fn().mockResolvedValue(null)
                        }),
                        create: jest.fn().mockImplementation((d: any) => Promise.resolve({ ...d, save: jest.fn().mockResolvedValue(d) })),
                        updateMany: jest.fn().mockResolvedValue({})
                    }
                }
            ],
        }).compile();

        service = module.get<RecoveryService>(RecoveryService);
        userKeysModel = module.get(getModelToken(UserKeys.name));
        trustedContactModel = module.get(getModelToken(TrustedContact.name));
        recoveryRequestModel = module.get(getModelToken(RecoveryRequest.name));
        otpModel = module.get(getModelToken(Otp.name));
    });

    describe('setupMasterKey', () => {
        it('should setup master key successfully', async () => {
            userKeysModel.findOneAndUpdate.mockResolvedValue(mockUserKeys);

            const result = await service.setupMasterKey({
                userId: 'user123',
                email: 'test@example.com',
                recoveryKeyHash: 'hash123',
                masterPasswordHash: 'mph123',
                masterPasswordSalt: 'salt123',
                vaultSalt: 'vaultSalt123',
                wrappedMasterSeed: 'wrappedSeed123',
                wrappedMasterSeedIv: 'iv123'
            });

            expect(userKeysModel.findOneAndUpdate).toHaveBeenCalledWith(
                { userId: 'user123' },
                expect.objectContaining({
                    userId: 'user123',
                    email: 'test@example.com',
                    recoveryKeyHash: 'hash123',
                    masterPasswordHash: 'mph123',
                    masterPasswordSalt: 'salt123',
                    vaultSalt: 'vaultSalt123',
                    wrappedMasterSeed: 'wrappedSeed123',
                    wrappedMasterSeedIv: 'iv123'
                }),
                { upsert: true, new: true }
            );
            expect(result).toEqual(mockUserKeys);
        });
    });

    describe('getUserKeys', () => {
        it('should return user keys', async () => {
            userKeysModel.findOne.mockResolvedValue(mockUserKeys);

            const result = await service.getUserKeys('user123');

            expect(userKeysModel.findOne).toHaveBeenCalledWith({ userId: 'user123' });
            expect(result).toEqual(mockUserKeys);
        });

        it('should return null if user not found', async () => {
            userKeysModel.findOne.mockResolvedValue(null);

            const result = await service.getUserKeys('nonexistent');

            expect(result).toBeNull();
        });
    });

    describe('verifyMasterPassword', () => {
        it('should return true for valid password', async () => {
            userKeysModel.findOne.mockResolvedValue(mockUserKeys);

            const result = await service.verifyMasterPassword('user123', 'mph123');

            expect(userKeysModel.findOne).toHaveBeenCalledWith({ userId: 'user123' });
            expect(result).toBe(true);
        });

        it('should return false for invalid password', async () => {
            userKeysModel.findOne.mockResolvedValue(mockUserKeys);

            const result = await service.verifyMasterPassword('user123', 'wrongHash');

            expect(result).toBe(false);
        });

        it('should return false if user not found', async () => {
            userKeysModel.findOne.mockResolvedValue(null);

            const result = await service.verifyMasterPassword('nonexistent', 'mph123');

            expect(result).toBe(false);
        });
    });

    describe('getVaultSalt', () => {
        it('should return vault salt', async () => {
            userKeysModel.findOne.mockResolvedValue(mockUserKeys);

            const result = await service.getVaultSalt('user123');

            expect(result).toBe('vaultSalt123');
        });

        it('should return null if user not found', async () => {
            userKeysModel.findOne.mockResolvedValue(null);

            const result = await service.getVaultSalt('nonexistent');

            expect(result).toBeNull();
        });
    });

    describe('getMasterPasswordSalt', () => {
        it('should return master password salt', async () => {
            userKeysModel.findOne.mockResolvedValue(mockUserKeys);

            const result = await service.getMasterPasswordSalt('user123');

            expect(result).toBe('salt123');
        });

        it('should return null if user not found', async () => {
            userKeysModel.findOne.mockResolvedValue(null);

            const result = await service.getMasterPasswordSalt('nonexistent');

            expect(result).toBeNull();
        });
    });

    describe('setupTrustedContacts', () => {
        it('should setup trusted contacts successfully', async () => {
            userKeysModel.findOne.mockResolvedValue(mockUserKeys);
            trustedContactModel.deleteMany.mockResolvedValue({});
            trustedContactModel.insertMany.mockImplementation((docs: any[]) => Promise.resolve(docs));

            const contacts = [
                { contactEmail: 'contact1@example.com', keyShard: 'shard1', shardIndex: 1 },
                { contactEmail: 'contact2@example.com', keyShard: 'shard2', shardIndex: 2 },
                { contactEmail: 'contact3@example.com', keyShard: 'shard3', shardIndex: 3 }
            ];

            await service.setupTrustedContacts('user123', contacts);

            expect(trustedContactModel.deleteMany).toHaveBeenCalledWith({ userId: 'user123' });
            expect(trustedContactModel.insertMany).toHaveBeenCalled();
        });

        it('should throw error if not exactly 3 contacts provided', async () => {
            await expect(service.setupTrustedContacts('user123', [
                { contactEmail: 'contact1@example.com', keyShard: 'shard1', shardIndex: 1 }
            ])).rejects.toThrow('Exactly 3 trusted contacts are required');
        });

        it('should throw error if user tries to add themselves as contact', async () => {
            userKeysModel.findOne.mockResolvedValue(mockUserKeys);

            await expect(service.setupTrustedContacts('user123', [
                { contactEmail: 'test@example.com', keyShard: 'shard1', shardIndex: 1 },
                { contactEmail: 'contact2@example.com', keyShard: 'shard2', shardIndex: 2 },
                { contactEmail: 'contact3@example.com', keyShard: 'shard3', shardIndex: 3 }
            ])).rejects.toThrow('You cannot add yourself as a trusted contact');
        });

        it('should throw error if duplicate contact emails provided', async () => {
            userKeysModel.findOne.mockResolvedValue(mockUserKeys);

            await expect(service.setupTrustedContacts('user123', [
                { contactEmail: 'contact1@example.com', keyShard: 'shard1', shardIndex: 1 },
                { contactEmail: 'contact1@example.com', keyShard: 'shard2', shardIndex: 2 },
                { contactEmail: 'contact3@example.com', keyShard: 'shard3', shardIndex: 3 }
            ])).rejects.toThrow('Trusted contacts must have unique email addresses');
        });
    });

    describe('getTrustedContacts', () => {
        it('should return trusted contacts', async () => {
            trustedContactModel.find.mockResolvedValue([mockTrustedContact]);

            const result = await service.getTrustedContacts('user123');

            expect(trustedContactModel.find).toHaveBeenCalledWith({ userId: 'user123' });
            expect(result).toEqual([mockTrustedContact]);
        });
    });

    describe('splitSecret', () => {
        it('should split secret into 3 shares with threshold 2', () => {
            const secret = 'testSecret123';
            const shares = service.splitSecret(secret);

            expect(shares).toHaveLength(3);
            expect(shares.every(share => typeof share === 'string')).toBe(true);
        });

        it('should handle hex input correctly', () => {
            const secret = 'a1b2c3d4e5f67890';
            const shares = service.splitSecret(secret);

            expect(shares).toHaveLength(3);
        });
    });

    describe('combineShares', () => {
        it('should combine shares to reconstruct secret', () => {
            const secret = 'testSecret123';
            const shares = service.splitSecret(secret);

            const reconstructed = service.combineShares([shares[0], shares[1]]);

            expect(reconstructed).toBe(secret);
        });

        it('should throw error if less than 2 shares provided', () => {
            const secret = 'testSecret123';
            const shares = service.splitSecret(secret);

            expect(() => service.combineShares([shares[0]])).toThrow('At least 2 shares are required');
        });
    });

    describe('generateOtp', () => {
        it('should generate OTP successfully', async () => {
            otpModel.updateMany.mockResolvedValue({});
            otpModel.create.mockImplementation((d: any) => Promise.resolve(d));

            const result = await service.generateOtp('user123', 'recovery');

            expect(otpModel.updateMany).toHaveBeenCalledWith(
                { userId: 'user123', purpose: 'recovery', used: false },
                { used: true }
            );
            expect(otpModel.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'user123',
                    purpose: 'recovery',
                })
            );
            expect(typeof result).toBe('string');
            expect(result).toHaveLength(6);
        });

        it('should invalidate existing OTPs for same user and purpose', async () => {
            otpModel.updateMany.mockResolvedValue({});
            otpModel.create.mockResolvedValue(mockOtp);

            await service.generateOtp('user123', 'recovery');

            expect(otpModel.updateMany).toHaveBeenCalledWith(
                { userId: 'user123', purpose: 'recovery', used: false },
                { used: true }
            );
        });
    });

    describe('verifyOtp', () => {
        it('should verify OTP successfully', async () => {
            const hashedCode = crypto.createHash('sha256').update('123456').digest('hex');
            const mockOtpResult = {
                ...mockOtp,
                code: hashedCode,
                save: jest.fn().mockResolvedValue({})
            };
            otpModel.findOne.mockReturnValue({
                sort: jest.fn().mockResolvedValue(mockOtpResult)
            });

            const result = await service.verifyOtp('user123', 'recovery', '123456');

            expect(result).toBe(true);
        });

        it('should return false for wrong OTP code', async () => {
            const hashedCode = crypto.createHash('sha256').update('123456').digest('hex');
            const mockOtpResult = {
                ...mockOtp,
                code: hashedCode,
                save: jest.fn().mockResolvedValue({})
            };
            otpModel.findOne.mockReturnValue({
                sort: jest.fn().mockResolvedValue(mockOtpResult)
            });

            const result = await service.verifyOtp('user123', 'recovery', 'wrongCode');

            expect(result).toBe(false);
        });

        it('should return false for expired OTP', async () => {
            // Mock returns null because query filters for non-expired
            otpModel.findOne.mockReturnValue({
                sort: jest.fn().mockResolvedValue(null)
            });

            const result = await service.verifyOtp('user123', 'recovery', '123456');

            expect(result).toBe(false);
        });

        it('should return false for used OTP', async () => {
            // Mock returns null because query filters for used: false
            otpModel.findOne.mockReturnValue({
                sort: jest.fn().mockResolvedValue(null)
            });

            const result = await service.verifyOtp('user123', 'recovery', '123456');

            expect(result).toBe(false);
        });
    });

    describe('createRecoveryRequest', () => {
        it('should create recovery request successfully', async () => {
            recoveryRequestModel.updateMany.mockResolvedValue({});
            recoveryRequestModel.create.mockResolvedValue(mockRecoveryRequest);

            const result = await service.createRecoveryRequest('user123');

            expect(recoveryRequestModel.updateMany).toHaveBeenCalledWith(
                { userId: 'user123', status: 'pending' },
                { status: 'expired' }
            );
            expect(recoveryRequestModel.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'user123',
                    approvedShards: [],
                    status: 'pending'
                })
            );
            expect(result).toEqual(mockRecoveryRequest);
        });
    });

    describe('getRecoveryRequest', () => {
        it('should return recovery request', async () => {
            const mockRequestResult = {
                ...mockRecoveryRequest,
                save: jest.fn().mockResolvedValue({})
            };
            recoveryRequestModel.findOne.mockImplementation(() => ({
                sort: jest.fn().mockResolvedValue(mockRequestResult),
                then: (resolve) => resolve(mockRequestResult)
            }));

            const result = await service.getRecoveryRequest('request123');
            expect(recoveryRequestModel.findOne).toHaveBeenCalledWith({ requestId: 'request123' });
            expect(result.requestId).toBe(mockRecoveryRequest.requestId);
            expect(result.userId).toBe(mockRecoveryRequest.userId);
        });
    });

    describe('approveShardForRequest', () => {
        it('should approve shard successfully', async () => {
            const mockRequestResult = {
                ...mockRecoveryRequest,
                approvedShards: [1],
                save: jest.fn().mockResolvedValue({})
            };
            recoveryRequestModel.findOne.mockImplementation(() => ({
                sort: jest.fn().mockResolvedValue(mockRequestResult),
                then: (resolve) => resolve(mockRequestResult)
            }));

            const result = await service.approveShardForRequest('request123', 2);

            expect(result.approvedShards).toContain(2);
            expect(result.status).toBe('complete');
        });

        it('should throw error if request not found', async () => {
            recoveryRequestModel.findOne.mockImplementation(() => ({
                sort: jest.fn().mockResolvedValue(null),
                then: (resolve) => resolve(null)
            }));

            await expect(service.approveShardForRequest('nonexistent', 1)).rejects.toThrow('Recovery request not found or expired');
        });

        it('should throw error if request expired', async () => {
            const expiredRequest = {
                ...mockRecoveryRequest,
                expiresAt: new Date(Date.now() - 1000),
                save: jest.fn().mockResolvedValue({})
            };
            recoveryRequestModel.findOne.mockImplementation(() => ({
                sort: jest.fn().mockResolvedValue(expiredRequest),
                then: (resolve) => resolve(expiredRequest)
            }));

            await expect(service.approveShardForRequest('request123', 1)).rejects.toThrow('Recovery request has expired');
        });
    });

    describe('generateMagicLinkToken', () => {
        it('should generate magic link token', async () => {
            trustedContactModel.updateOne.mockResolvedValue({});

            const result = await service.generateMagicLinkToken('user123', 'contact@example.com');

            expect(result).toBeDefined();
            expect(typeof result).toBe('string');
            expect(result).toHaveLength(64); // 32 bytes hex
        });
    });

    describe('validateMagicLinkToken', () => {
        it('should validate magic link token', async () => {
            trustedContactModel.findOne.mockResolvedValue(mockTrustedContact);

            const result = await service.validateMagicLinkToken('validToken');

            expect(result).toEqual({
                userId: 'user123',
                shardIndex: 1,
                keyShard: 'shard123'
            });
        });

        it('should return null for invalid token', async () => {
            trustedContactModel.findOne.mockResolvedValue(null);

            const result = await service.validateMagicLinkToken('invalidToken');

            expect(result).toBeNull();
        });
    });

    describe('markContactApproved', () => {
        it('should mark contact as approved', async () => {
            trustedContactModel.updateOne.mockResolvedValue({});

            await service.markContactApproved('validToken');

            expect(trustedContactModel.updateOne).toHaveBeenCalledWith(
                { magicLinkToken: 'validToken' },
                { status: 'approved' }
            );
        });
    });
});