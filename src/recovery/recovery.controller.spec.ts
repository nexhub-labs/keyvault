import { Test, TestingModule } from '@nestjs/testing';
import { RecoveryController } from './recovery.controller';
import { RecoveryService } from './recovery.service';
import { EmailService } from '../email/email.service';
import { ConfigService } from '@nestjs/config';
import { APIGuard } from '../security/api.guard';
import { SupabaseAuthGuard } from '../security/supabase-auth.guard';
import { SupabaseService } from 'src/supabase/supabase.service';
import { HttpException, HttpStatus } from '@nestjs/common';
import * as crypto from 'crypto';

describe('RecoveryController', () => {
    let controller: RecoveryController;
    let recoveryService: RecoveryService;
    let emailService: EmailService;
    let configService: ConfigService;

    const mockUser = {
        id: 'user123',
        email: 'test@example.com'
    };

    const mockRecoveryService = {
        setupMasterKey: jest.fn(),
        getUserKeys: jest.fn(),
        verifyMasterPassword: jest.fn(),
        getVaultSalt: jest.fn(),
        getMasterPasswordSalt: jest.fn(),
        setupTrustedContacts: jest.fn(),
        getTrustedContacts: jest.fn(),
        splitSecret: jest.fn(),
        combineShares: jest.fn(),
        generateOtp: jest.fn(),
        verifyOtp: jest.fn(),
        createRecoveryRequest: jest.fn().mockImplementation(() => Promise.resolve({ requestId: crypto.randomUUID() })),
        getRecoveryRequest: jest.fn(),
        approveShardForRequest: jest.fn(),
        generateMagicLinkToken: jest.fn(),
        validateMagicLinkToken: jest.fn(),
        markContactApproved: jest.fn(),
        recoveryRequestModel: {
            findOne: jest.fn().mockReturnValue({
                sort: jest.fn().mockResolvedValue(null)
            }),
            find: jest.fn().mockResolvedValue([])
        }
    };

    const mockEmailService = {
        sendOtpEmail: jest.fn(),
        sendMagicLinkEmail: jest.fn()
    };

    const mockConfigService = {
        get: jest.fn()
    };

    beforeEach(async () => {
        const module: TestingModule = await Test.createTestingModule({
            controllers: [RecoveryController],
            providers: [
                {
                    provide: RecoveryService,
                    useValue: mockRecoveryService
                },
                {
                    provide: EmailService,
                    useValue: mockEmailService
                },
                {
                    provide: ConfigService,
                    useValue: mockConfigService
                },
                {
                    provide: APIGuard,
                    useValue: {}
                },
                {
                    provide: SupabaseAuthGuard,
                    useValue: { canActivate: () => true }
                },
                {
                    provide: SupabaseService,
                    useValue: {}
                }
            ],
        }).compile();

        controller = module.get<RecoveryController>(RecoveryController);
        recoveryService = module.get<RecoveryService>(RecoveryService);
        emailService = module.get<EmailService>(EmailService);
        configService = module.get<ConfigService>(ConfigService);
    });

    describe('setupMasterKey', () => {
        it('should setup master key successfully', async () => {
            const setupData = {
                recoveryKeyHash: 'hash123',
                masterPasswordHash: 'mph123',
                masterPasswordSalt: 'salt123',
                vaultSalt: 'vaultSalt123',
                wrappedMasterSeed: 'wrappedSeed123',
                wrappedMasterSeedIv: 'iv123'
            };

            const req = { user: mockUser };
            mockRecoveryService.setupMasterKey.mockResolvedValue({});

            const result = await controller.setupMasterKey(req, setupData);

            expect(mockRecoveryService.setupMasterKey).toHaveBeenCalledWith({
                userId: 'user123',
                email: 'test@example.com',
                ...setupData
            });
            expect(result).toEqual({ message: 'Master key setup complete' });
        });
    });

    describe('setupTrustedContacts', () => {
        it('should setup trusted contacts successfully', async () => {
            const contacts = [
                { email: 'contact1@example.com', keyShard: 'shard1', shardIndex: 1 },
                { email: 'contact2@example.com', keyShard: 'shard2', shardIndex: 2 },
                { email: 'contact3@example.com', keyShard: 'shard3', shardIndex: 3 }
            ];

            const req = { user: mockUser };
            mockRecoveryService.setupTrustedContacts.mockResolvedValue({});

            const result = await controller.setupTrustedContacts(req, { contacts });

            expect(mockRecoveryService.setupTrustedContacts).toHaveBeenCalledWith('user123', [
                { contactEmail: 'contact1@example.com', keyShard: 'shard1', shardIndex: 1 },
                { contactEmail: 'contact2@example.com', keyShard: 'shard2', shardIndex: 2 },
                { contactEmail: 'contact3@example.com', keyShard: 'shard3', shardIndex: 3 }
            ]);
            expect(result).toEqual({ message: 'Trusted contacts configured' });
        });
    });

    describe('requestRecoveryOtp', () => {
        it('should request OTP successfully', async () => {
            const body = { recoveryKeyHash: 'hash123' };
            const mockUserKeys = { userId: 'user123', email: 'test@example.com' };

            mockRecoveryService['userKeysModel'] = {
                findOne: jest.fn().mockResolvedValue(mockUserKeys)
            };
            mockRecoveryService.generateOtp.mockResolvedValue('123456');
            mockEmailService.sendOtpEmail.mockResolvedValue(undefined);

            const result = await controller.requestRecoveryOtp(body);

            expect(mockRecoveryService.generateOtp).toHaveBeenCalledWith('user123', 'recovery');
            expect(mockEmailService.sendOtpEmail).toHaveBeenCalledWith('test@example.com', '123456');
            expect(result).toEqual({ message: 'OTP sent to registered email' });
        });

        it('should throw error for invalid recovery key', async () => {
            const body = { recoveryKeyHash: 'invalidHash' };

            mockRecoveryService['userKeysModel'] = {
                findOne: jest.fn().mockResolvedValue(null)
            };

            await expect(controller.requestRecoveryOtp(body)).rejects.toThrow(
                new HttpException('Invalid recovery key', HttpStatus.UNAUTHORIZED)
            );
        });
    });

    describe('verifyRecoveryOtp', () => {
        it('should verify OTP successfully', async () => {
            const body = { recoveryKeyHash: 'hash123', otp: '123456' };
            const mockUserKeys = {
                userId: 'user123',
                email: 'test@example.com',
                vaultSalt: 'vaultSalt123',
                masterPasswordSalt: 'salt123'
            };

            mockRecoveryService['userKeysModel'] = {
                findOne: jest.fn().mockResolvedValue(mockUserKeys)
            };
            mockRecoveryService.verifyOtp.mockResolvedValue(true);

            const result = await controller.verifyRecoveryOtp(body);

            expect(mockRecoveryService.verifyOtp).toHaveBeenCalledWith('user123', 'recovery', '123456');
            expect(result).toEqual({
                vaultSalt: 'vaultSalt123',
                masterPasswordSalt: 'salt123'
            });
        });

        it('should throw error for invalid OTP', async () => {
            const body = { recoveryKeyHash: 'hash123', otp: 'invalidOTP' };
            const mockUserKeys = { userId: 'user123', email: 'test@example.com' };

            mockRecoveryService['userKeysModel'] = {
                findOne: jest.fn().mockResolvedValue(mockUserKeys)
            };
            mockRecoveryService.verifyOtp.mockResolvedValue(false);

            await expect(controller.verifyRecoveryOtp(body)).rejects.toThrow(
                new HttpException('Invalid or expired OTP', HttpStatus.UNAUTHORIZED)
            );
        });
    });

    describe('requestTrustedContactRecovery', () => {
        it('should request trusted contact recovery successfully', async () => {
            const req = { user: mockUser };
            const mockRequest = {
                requestId: 'request123',
                approvedShards: [],
                status: 'pending'
            };
            const mockContacts = [
                { contactEmail: 'contact1@example.com', shardIndex: 1 },
                { contactEmail: 'contact2@example.com', shardIndex: 2 },
                { contactEmail: 'contact3@example.com', shardIndex: 3 }
            ];

            mockRecoveryService.createRecoveryRequest.mockResolvedValue(mockRequest);
            mockRecoveryService.getTrustedContacts.mockResolvedValue(mockContacts);
            mockRecoveryService.generateMagicLinkToken.mockResolvedValue('token123');
            mockConfigService.get.mockReturnValue('http://localhost:3000');
            mockEmailService.sendMagicLinkEmail.mockResolvedValue(undefined);

            const result = await controller.requestTrustedContactRecovery(req);

            expect(mockRecoveryService.createRecoveryRequest).toHaveBeenCalledWith('user123');
            expect(mockRecoveryService.getTrustedContacts).toHaveBeenCalledWith('user123');
            expect(mockRecoveryService.generateMagicLinkToken).toHaveBeenCalledTimes(3);
            expect(mockEmailService.sendMagicLinkEmail).toHaveBeenCalledTimes(3);
            expect(result).toEqual({
                message: 'Recovery request created. Magic links sent to trusted contacts.',
                requestId: 'request123'
            });
        });

        it('should throw error if trusted contacts not configured', async () => {
            const req = { user: mockUser };

            mockRecoveryService.createRecoveryRequest.mockResolvedValue({});
            mockRecoveryService.getTrustedContacts.mockResolvedValue([]);

            await expect(controller.requestTrustedContactRecovery(req)).rejects.toThrow(
                new HttpException('Trusted contacts not configured', HttpStatus.BAD_REQUEST)
            );
        });
    });

    describe('approveTrustedContactRecovery', () => {
        it('should approve trusted contact recovery successfully', async () => {
            const token = 'validToken';
            const requestId = 'request123';
            const contactInfo = {
                userId: 'user123',
                shardIndex: 1,
                keyShard: 'shard123'
            };
            const mockRequest = {
                requestId: 'request123',
                approvedShards: [1],
                status: 'pending'
            };

            mockRecoveryService.validateMagicLinkToken.mockResolvedValue(contactInfo);
            mockRecoveryService['recoveryRequestModel'] = {
                findOne: jest.fn().mockReturnValue({
                    sort: jest.fn().mockResolvedValue(mockRequest)
                }),
                find: jest.fn().mockResolvedValue([mockRequest])
            };
            mockRecoveryService.approveShardForRequest.mockResolvedValue({});
            mockRecoveryService.markContactApproved.mockResolvedValue(undefined);

            const result = await controller.approveTrustedContactRecovery(token, requestId);

            expect(mockRecoveryService.validateMagicLinkToken).toHaveBeenCalledWith(token);
            expect(mockRecoveryService.approveShardForRequest).toHaveBeenCalledWith('request123', 1);
            expect(mockRecoveryService.markContactApproved).toHaveBeenCalledWith(token);
            expect(result).toEqual({
                message: 'Thank you! Your approval has been recorded.',
                approved: true
            });
        });

        it('should throw error for invalid magic link', async () => {
            const token = 'invalidToken';
            const requestId = 'request123';

            mockRecoveryService.validateMagicLinkToken.mockResolvedValue(null);

            await expect(controller.approveTrustedContactRecovery(token, requestId)).rejects.toThrow(
                new HttpException('Invalid or expired magic link', HttpStatus.UNAUTHORIZED)
            );
        });
    });

    describe('verifyMasterPassword', () => {
        it('should verify master password successfully', async () => {
            const req = { user: mockUser };
            const body = { masterPasswordHash: 'validHash' };
            const mockUserKeys = {
                wrappedMasterSeed: 'wrappedSeed123',
                wrappedMasterSeedIv: 'iv123',
                vaultSalt: 'vaultSalt123',
                masterPasswordSalt: 'salt123'
            };

            mockRecoveryService.verifyMasterPassword.mockResolvedValue(true);
            mockRecoveryService.getUserKeys.mockResolvedValue(mockUserKeys);

            const result = await controller.verifyMasterPassword(req, body);

            expect(mockRecoveryService.verifyMasterPassword).toHaveBeenCalledWith('user123', 'validHash');
            expect(mockRecoveryService.getUserKeys).toHaveBeenCalledWith('user123');
            expect(result).toEqual({
                valid: true,
                wrappedMasterSeed: 'wrappedSeed123',
                wrappedMasterSeedIv: 'iv123',
                vaultSalt: 'vaultSalt123',
                masterPasswordSalt: 'salt123'
            });
        });

        it('should throw error for invalid master password', async () => {
            const req = { user: mockUser };
            const body = { masterPasswordHash: 'invalidHash' };

            mockRecoveryService.verifyMasterPassword.mockResolvedValue(false);

            await expect(controller.verifyMasterPassword(req, body)).rejects.toThrow(
                new HttpException('Invalid master password', HttpStatus.UNAUTHORIZED)
            );
        });
    });

    describe('getVaultSalt', () => {
        it('should return vault salt', async () => {
            const req = { user: mockUser };
            mockRecoveryService.getVaultSalt.mockResolvedValue('vaultSalt123');

            const result = await controller.getVaultSalt(req);

            expect(mockRecoveryService.getVaultSalt).toHaveBeenCalledWith('user123');
            expect(result).toEqual({ vaultSalt: 'vaultSalt123' });
        });

        it('should throw error if vault salt not found', async () => {
            const req = { user: mockUser };
            mockRecoveryService.getVaultSalt.mockResolvedValue(null);

            await expect(controller.getVaultSalt(req)).rejects.toThrow(
                new HttpException('Vault salt not found', HttpStatus.NOT_FOUND)
            );
        });
    });

    describe('getMasterPasswordStatus', () => {
        it('should return master password status', async () => {
            const req = { user: mockUser };
            const mockUserKeys = { masterPasswordSalt: 'salt123' };

            mockRecoveryService.getUserKeys.mockResolvedValue(mockUserKeys);

            const result = await controller.getMasterPasswordStatus(req);

            expect(mockRecoveryService.getUserKeys).toHaveBeenCalledWith('user123');
            expect(result).toEqual({
                hasMasterSetup: true,
                masterPasswordSalt: 'salt123'
            });
        });

        it('should return false if master password not setup', async () => {
            const req = { user: mockUser };

            mockRecoveryService.getUserKeys.mockResolvedValue(null);

            const result = await controller.getMasterPasswordStatus(req);

            expect(result).toEqual({
                hasMasterSetup: false,
                masterPasswordSalt: undefined
            });
        });
    });

    describe('getTrustedContacts', () => {
        it('should return trusted contacts', async () => {
            const req = { user: mockUser };
            const mockContacts = [
                { contactEmail: 'contact1@example.com', shardIndex: 1, status: 'pending' },
                { contactEmail: 'contact2@example.com', shardIndex: 2, status: 'approved' }
            ];

            mockRecoveryService.getTrustedContacts.mockResolvedValue(mockContacts);

            const result = await controller.getTrustedContacts(req);

            expect(mockRecoveryService.getTrustedContacts).toHaveBeenCalledWith('user123');
            expect(result).toEqual({
                contacts: [
                    { email: 'contact1@example.com', shardIndex: 1, status: 'pending' },
                    { email: 'contact2@example.com', shardIndex: 2, status: 'approved' }
                ]
            });
        });
    });

    describe('checkRecoveryStatus', () => {
        it('should return recovery status - no request', async () => {
            const req = { user: mockUser };

            mockRecoveryService['recoveryRequestModel'] = {
                findOne: jest.fn().mockReturnValue({
                    sort: jest.fn().mockResolvedValue(null)
                }),
                find: jest.fn().mockResolvedValue([])
            };

            const result = await controller.checkRecoveryStatus(req);

            expect(result).toEqual({ status: 'no_request' });
        });

        it('should return recovery status - pending', async () => {
            const req = { user: mockUser };
            const mockRequest = {
                approvedShards: [1],
                status: 'pending'
            };

            mockRecoveryService['recoveryRequestModel'] = {
                findOne: jest.fn().mockReturnValue({
                    sort: jest.fn().mockResolvedValue(mockRequest)
                }),
                find: jest.fn().mockResolvedValue([mockRequest])
            };

            const result = await controller.checkRecoveryStatus(req);

            expect(result).toEqual({
                status: 'pending',
                approvedCount: 1,
                requiredCount: 2
            });
        });

        it('should return recovery status - complete', async () => {
            const req = { user: mockUser };
            const mockRequest = {
                approvedShards: [1, 2],
                status: 'complete'
            };
            const mockContacts = [
                { keyShard: 'shard1', shardIndex: 1 },
                { keyShard: 'shard2', shardIndex: 2 }
            ];
            const mockUserKeys = { vaultSalt: 'vaultSalt123' };

            mockRecoveryService['recoveryRequestModel'] = {
                findOne: jest.fn().mockReturnValue({
                    sort: jest.fn().mockResolvedValue(mockRequest)
                }),
                find: jest.fn().mockResolvedValue([mockRequest])
            };
            mockRecoveryService.getTrustedContacts.mockResolvedValue(mockContacts);
            mockRecoveryService.getUserKeys.mockResolvedValue(mockUserKeys);

            const result = await controller.checkRecoveryStatus(req);

            expect(result).toEqual({
                status: 'complete',
                shards: ['shard1', 'shard2'],
                vaultSalt: 'vaultSalt123'
            });
        });
    });
});