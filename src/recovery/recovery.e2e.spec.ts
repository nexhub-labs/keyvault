import { Test, TestingModule } from "@nestjs/testing";
import { type RequestWithUser } from "../security/supabase-auth.guard";
import { RecoveryController } from "./recovery.controller";
import { RecoveryService } from "./recovery.service";
import { EmailService } from "../email/email.service";
import { ConfigService } from "@nestjs/config";
import { UserKeys, UserKeysDocument } from "../schemas/user-keys.schema";
import {
    TrustedContact,
    TrustedContactDocument,
} from "../schemas/trusted-contact.schema";
import {
    RecoveryRequest,
    RecoveryRequestDocument,
} from "../schemas/recovery-request.schema";
import { Otp, OtpDocument } from "../schemas/otp.schema";
import { getModelToken } from "@nestjs/mongoose";
import { SupabaseAuthGuard } from "../security/supabase-auth.guard";
import { SupabaseService } from "../supabase/supabase.service";
import * as crypto from "crypto";
import { APIGuard } from "../security/api.guard";

describe("RecoveryController E2E Tests", () => {
    let controller: RecoveryController;
    let recoveryService: RecoveryService;
    let emailService: EmailService;
    let configService: ConfigService;
    let userKeysModel: any;
    let trustedContactModel: any;
    let recoveryRequestModel: any;
    let otpModel: any;

    const mockUser = {
        id: "user123",
        email: "test@example.com",
    };

    const mockUserKeys = {
        userId: "user123",
        email: "test@example.com",
        recoveryKeyHash: "recoveryHash123",
        masterPasswordHash: "masterHash123",
        masterPasswordSalt: "salt123",
        vaultSalt: "vaultSalt123",
        wrappedMasterSeed: "wrappedSeed123",
        wrappedMasterSeedIv: "iv123",
    };

    const mockContacts = [
        {
            userId: "user123",
            contactEmail: "contact1@example.com",
            keyShard: "shard1",
            shardIndex: 1,
            status: "pending",
        },
        {
            userId: "user123",
            contactEmail: "contact2@example.com",
            keyShard: "shard2",
            shardIndex: 2,
            status: "pending",
        },
        {
            userId: "user123",
            contactEmail: "contact3@example.com",
            keyShard: "shard3",
            shardIndex: 3,
            status: "pending",
        },
    ];

    const mockRecoveryRequest = {
        userId: "user123",
        requestId: "request123",
        approvedShards: [],
        status: "pending",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    };

    const mockOtp = {
        userId: "user123",
        code: crypto.createHash("sha256").update("123456").digest("hex"),
        purpose: "recovery",
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        used: false,
    };

    beforeEach(async () => {
        const module: TestingModule = await Test.createTestingModule({
            controllers: [RecoveryController],
            providers: [
                RecoveryService,
                {
                    provide: EmailService,
                    useValue: {
                        sendOtpEmail: jest.fn().mockResolvedValue(undefined),
                        sendMagicLinkEmail: jest.fn().mockResolvedValue(undefined),
                        sendSupabaseRecoveryEmail: jest.fn().mockResolvedValue(undefined),
                    },
                },
                {
                    provide: ConfigService,
                    useValue: {
                        get: jest.fn().mockReturnValue("http://localhost:3000"),
                    },
                },
                {
                    provide: getModelToken(UserKeys.name),
                    useValue: {
                        findOne: jest.fn(),
                        findOneAndUpdate: jest.fn(),
                        create: jest.fn(),
                    },
                },
                {
                    provide: getModelToken(TrustedContact.name),
                    useValue: {
                        find: jest.fn(),
                        findOne: jest.fn(),
                        deleteMany: jest.fn(),
                        insertMany: jest.fn(),
                        updateOne: jest.fn(),
                    },
                },
                {
                    provide: getModelToken(RecoveryRequest.name),
                    useValue: {
                        findOne: jest.fn().mockReturnValue({
                            sort: jest.fn().mockResolvedValue(null),
                        }),
                        create: jest.fn().mockImplementation((d: any) =>
                            Promise.resolve({
                                ...d,
                                requestId: d.requestId || crypto.randomUUID(),
                                save: jest.fn().mockResolvedValue(d),
                            }),
                        ),
                        updateMany: jest.fn().mockResolvedValue({}),
                        find: jest.fn(),
                    },
                },
                {
                    provide: getModelToken(Otp.name),
                    useValue: {
                        findOne: jest.fn().mockReturnValue({
                            sort: jest.fn().mockResolvedValue(null),
                        }),
                        create: jest.fn().mockImplementation((d: any) =>
                            Promise.resolve({
                                ...d,
                                save: jest.fn().mockResolvedValue(d),
                            }),
                        ),
                        updateMany: jest.fn().mockResolvedValue({}),
                    },
                },
                {
                    provide: APIGuard,
                    useValue: {},
                },
                {
                    provide: SupabaseAuthGuard,
                    useValue: { canActivate: () => true },
                },
                {
                    provide: SupabaseService,
                    useValue: {},
                },
            ],
        }).compile();

        controller = module.get<RecoveryController>(RecoveryController);
        recoveryService = module.get<RecoveryService>(RecoveryService);
        emailService = module.get<EmailService>(EmailService);
        configService = module.get<ConfigService>(ConfigService);
        userKeysModel = module.get(getModelToken(UserKeys.name));
        trustedContactModel = module.get(getModelToken(TrustedContact.name));
        recoveryRequestModel = module.get(getModelToken(RecoveryRequest.name));
        otpModel = module.get(getModelToken(Otp.name));
    });

    describe("Complete Recovery Flow - OTP Method", () => {
        it("should complete full OTP recovery flow", async () => {
            // Step 1: Request OTP
            userKeysModel.findOne.mockResolvedValue(mockUserKeys);
            otpModel.updateMany.mockResolvedValue({});
            otpModel.create.mockResolvedValue(mockOtp);
            emailService.sendOtpEmail = jest.fn().mockResolvedValue(undefined);

            const otpRequestResult = await controller.requestRecoveryOtp({
                email: "test@example.com",
                recoveryKeyHash: "recoveryHash123",
            });

            expect(otpRequestResult).toEqual({
                message: "OTP sent to registered email",
            });

            // Step 2: Verify OTP
            const hashedCode = crypto
                .createHash("sha256")
                .update("123456")
                .digest("hex");
            const mockOtpResult = {
                ...mockOtp,
                code: hashedCode,
                save: jest.fn().mockResolvedValue({}),
            };
            otpModel.findOne.mockReturnValue({
                sort: jest.fn().mockResolvedValue(mockOtpResult),
            });

            const otpVerifyResult = await controller.verifyRecoveryOtp({
                email: "test@example.com",
                recoveryKeyHash: "recoveryHash123",
                otp: "123456",
            });

            expect(otpVerifyResult).toEqual({
                vaultSalt: "vaultSalt123",
                masterPasswordSalt: "salt123",
            });
        });

        it("should handle OTP recovery flow with invalid recovery key", async () => {
            userKeysModel.findOne.mockResolvedValue(null);

            await expect(
                controller.requestRecoveryOtp({
                    email: "test@example.com",
                    recoveryKeyHash: "invalidHash",
                }),
            ).rejects.toThrow();
        });

        it("should handle OTP recovery flow with expired OTP", async () => {
            userKeysModel.findOne.mockResolvedValue(mockUserKeys);
            const expiredOtp = {
                ...mockOtp,
                expiresAt: new Date(Date.now() - 1000), // Expired
                save: jest.fn().mockResolvedValue({}),
            };
            // Mock returns null because query filters for non-expired
            otpModel.findOne.mockReturnValue({
                sort: jest.fn().mockResolvedValue(null),
            });

            await expect(
                controller.verifyRecoveryOtp({
                    email: "test@example.com",
                    recoveryKeyHash: "recoveryHash123",
                    otp: "123456",
                }),
            ).rejects.toThrow();
        });
    });

    describe("Complete Recovery Flow - Trusted Contacts Method", () => {
        it("should complete full trusted contacts recovery flow", async () => {
            const req = { user: mockUser } as unknown as RequestWithUser;

            // Step 1: Request trusted contact recovery
            recoveryService.createRecoveryRequest = jest
                .fn()
                .mockResolvedValue(mockRecoveryRequest);
            recoveryService.getTrustedContacts = jest
                .fn()
                .mockResolvedValue(mockContacts);
            recoveryService.generateMagicLinkToken = jest
                .fn()
                .mockResolvedValue("magicToken123");
            configService.get = jest.fn().mockReturnValue("http://localhost:3000");
            emailService.sendMagicLinkEmail = jest.fn().mockResolvedValue(undefined);

            const requestResult = await controller.requestTrustedContactRecovery(req);

            expect(requestResult).toEqual({
                message:
                    "Recovery request created. Magic links sent to trusted contacts.",
                requestId: "request123",
            });

            // Step 2: First contact approves
            recoveryService.validateMagicLinkToken = jest.fn().mockResolvedValue({
                userId: "user123",
                shardIndex: 1,
                keyShard: "shard1",
            });
            recoveryRequestModel.find.mockResolvedValue([mockRecoveryRequest]);
            recoveryService.approveShardForRequest = jest.fn().mockResolvedValue({
                ...mockRecoveryRequest,
                approvedShards: [1],
            });

            const approvalResult1 = await controller.approveTrustedContactRecovery(
                "magicToken123",
                "request123",
            );

            expect(approvalResult1).toEqual({
                message: "Thank you! Your approval has been recorded.",
                approved: true,
            });

            // Step 3: Second contact approves (should complete recovery)
            recoveryService.validateMagicLinkToken = jest.fn().mockResolvedValue({
                userId: "user123",
                shardIndex: 2,
                keyShard: "shard2",
            });
            recoveryService.approveShardForRequest = jest.fn().mockResolvedValue({
                ...mockRecoveryRequest,
                approvedShards: [1, 2],
                status: "complete",
            });

            const approvalResult2 = await controller.approveTrustedContactRecovery(
                "magicToken456",
                "request123",
            );

            expect(approvalResult2).toEqual({
                message: "Thank you! Your approval has been recorded.",
                approved: true,
            });

            // Step 4: Check recovery status
            recoveryRequestModel.findOne.mockReturnValue({
                sort: jest.fn().mockResolvedValue({
                    ...mockRecoveryRequest,
                    approvedShards: [1, 2],
                    status: "complete",
                }),
            });
            recoveryService.getTrustedContacts = jest
                .fn()
                .mockResolvedValue(mockContacts);
            recoveryService.getUserKeys = jest.fn().mockResolvedValue(mockUserKeys);

            const statusResult = await controller.checkRecoveryStatus(req);

            expect(statusResult).toEqual({
                status: "complete",
                shards: ["shard1", "shard2"],
                vaultSalt: "vaultSalt123",
            });
        });

        it("should handle trusted contacts recovery with insufficient approvals", async () => {
            const req = { user: mockUser } as unknown as RequestWithUser;

            recoveryService.createRecoveryRequest = jest
                .fn()
                .mockResolvedValue(mockRecoveryRequest);
            recoveryService.getTrustedContacts = jest
                .fn()
                .mockResolvedValue(mockContacts);
            recoveryService.generateMagicLinkToken = jest
                .fn()
                .mockResolvedValue("magicToken123");
            configService.get = jest.fn().mockReturnValue("http://localhost:3000");
            emailService.sendMagicLinkEmail = jest.fn().mockResolvedValue(undefined);

            await controller.requestTrustedContactRecovery(req);

            // Only one approval
            recoveryService.validateMagicLinkToken = jest.fn().mockResolvedValue({
                userId: "user123",
                shardIndex: 1,
                keyShard: "shard1",
            });
            recoveryRequestModel.find.mockResolvedValue([mockRecoveryRequest]);
            recoveryService.approveShardForRequest = jest.fn().mockResolvedValue({
                ...mockRecoveryRequest,
                approvedShards: [1],
            });

            await controller.approveTrustedContactRecovery(
                "magicToken123",
                "request123",
            );

            // Check status - should be pending
            recoveryRequestModel.findOne.mockReturnValue({
                sort: jest.fn().mockResolvedValue({
                    ...mockRecoveryRequest,
                    approvedShards: [1],
                    status: "pending",
                }),
            });

            const statusResult = await controller.checkRecoveryStatus(req);

            expect(statusResult).toEqual({
                status: "pending",
                approvedCount: 1,
                requiredCount: 2,
            });
        });
    });

    describe("Master Password Verification Flow", () => {
        it("should complete master password verification flow", async () => {
            const req = { user: mockUser } as unknown as RequestWithUser;
            const body = { masterPasswordHash: "masterHash123" };

            recoveryService.verifyMasterPassword = jest.fn().mockResolvedValue(true);
            recoveryService.getUserKeys = jest.fn().mockResolvedValue(mockUserKeys);

            const result = await controller.verifyMasterPassword(req, body);

            expect(result).toEqual({
                valid: true,
                wrappedMasterSeed: "wrappedSeed123",
                wrappedMasterSeedIv: "iv123",
                vaultSalt: "vaultSalt123",
                masterPasswordSalt: "salt123",
            });
        });

        it("should handle invalid master password", async () => {
            const req = { user: mockUser } as unknown as RequestWithUser;
            const body = { masterPasswordHash: "wrongHash" };

            recoveryService.verifyMasterPassword = jest.fn().mockResolvedValue(false);

            await expect(
                controller.verifyMasterPassword(req, body),
            ).rejects.toThrow();
        });
    });

    describe("Setup Flow Integration", () => {
        it("should complete master key setup flow", async () => {
            const req = { user: mockUser } as unknown as RequestWithUser;
            const setupData = {
                recoveryKeyHash: "recoveryHash123",
                masterPasswordHash: "masterHash123",
                masterPasswordSalt: "salt123",
                vaultSalt: "vaultSalt123",
                wrappedMasterSeed: "wrappedSeed123",
                wrappedMasterSeedIv: "iv123",
            };

            recoveryService.setupMasterKey = jest
                .fn()
                .mockResolvedValue(mockUserKeys);

            const result = await controller.setupMasterKey(req, setupData);

            expect(recoveryService.setupMasterKey).toHaveBeenCalledWith({
                userId: "user123",
                email: "test@example.com",
                ...setupData,
            });
            expect(result).toEqual({ message: "Master key setup complete" });
        });

        it("should complete trusted contacts setup flow", async () => {
            const req = { user: mockUser } as unknown as RequestWithUser;
            const contactsData = {
                contacts: [
                    { email: "contact1@example.com", keyShard: "shard1", shardIndex: 1 },
                    { email: "contact2@example.com", keyShard: "shard2", shardIndex: 2 },
                    { email: "contact3@example.com", keyShard: "shard3", shardIndex: 3 },
                ],
            };

            recoveryService.setupTrustedContacts = jest
                .fn()
                .mockResolvedValue(mockContacts);

            const result = await controller.setupTrustedContacts(req, contactsData);

            expect(recoveryService.setupTrustedContacts).toHaveBeenCalledWith(
                "user123",
                [
                    {
                        contactEmail: "contact1@example.com",
                        keyShard: "shard1",
                        shardIndex: 1,
                    },
                    {
                        contactEmail: "contact2@example.com",
                        keyShard: "shard2",
                        shardIndex: 2,
                    },
                    {
                        contactEmail: "contact3@example.com",
                        keyShard: "shard3",
                        shardIndex: 3,
                    },
                ],
            );
            expect(result).toEqual({ message: "Trusted contacts configured" });
        });
    });

    describe("Status and Information Queries", () => {
        it("should get vault salt successfully", async () => {
            const req = { user: mockUser } as unknown as RequestWithUser;

            recoveryService.getVaultSalt = jest
                .fn()
                .mockResolvedValue("vaultSalt123");

            const result = await controller.getVaultSalt(req);

            expect(result).toEqual({ vaultSalt: "vaultSalt123" });
        });

        it("should get master password status", async () => {
            const req = { user: mockUser } as unknown as RequestWithUser;

            recoveryService.getUserKeys = jest.fn().mockResolvedValue(mockUserKeys);

            const result = await controller.getMasterPasswordStatus(req);

            expect(result).toEqual({
                hasMasterSetup: true,
                masterPasswordSalt: "salt123",
            });
        });

        it("should get trusted contacts", async () => {
            const req = { user: mockUser } as unknown as RequestWithUser;

            recoveryService.getTrustedContacts = jest
                .fn()
                .mockResolvedValue(mockContacts);

            const result = await controller.getTrustedContacts(req);

            expect(result).toEqual({
                contacts: [
                    { email: "contact1@example.com", shardIndex: 1, status: "pending" },
                    { email: "contact2@example.com", shardIndex: 2, status: "pending" },
                    { email: "contact3@example.com", shardIndex: 3, status: "pending" },
                ],
            });
        });

        it("should handle no recovery request status", async () => {
            const req = { user: mockUser } as unknown as RequestWithUser;

            recoveryRequestModel.findOne.mockImplementation(() => ({
                sort: jest.fn().mockResolvedValue(null),
                then: (resolve: (v: unknown) => void) => resolve(null),
            }));

            const result = await controller.checkRecoveryStatus(req);

            expect(result).toEqual({ status: "no_request" });
        });
    });

    describe("Error Handling and Edge Cases", () => {
        it("should handle database errors gracefully", async () => {
            const req = { user: mockUser } as unknown as RequestWithUser;

            // Simulate database error
            recoveryService.getUserKeys = jest
                .fn()
                .mockRejectedValue(new Error("Database connection failed"));

            await expect(controller.getVaultSalt(req)).rejects.toThrow();
        });

        it("should handle missing user data", async () => {
            const req = { user: mockUser } as unknown as RequestWithUser;

            recoveryService.getUserKeys = jest.fn().mockResolvedValue(null);

            const result = await controller.getMasterPasswordStatus(req);

            expect(result).toEqual({
                hasMasterSetup: false,
                masterPasswordSalt: undefined,
            });
        });

        it("should handle concurrent recovery requests", async () => {
            const req = { user: mockUser } as unknown as RequestWithUser;

            recoveryService.createRecoveryRequest = jest.fn().mockImplementation(() =>
                Promise.resolve({
                    ...mockRecoveryRequest,
                    requestId: crypto.randomUUID(),
                }),
            );
            recoveryService.getTrustedContacts = jest
                .fn()
                .mockResolvedValue(mockContacts);
            recoveryService.generateMagicLinkToken = jest
                .fn()
                .mockImplementation(() =>
                    Promise.resolve(crypto.randomBytes(16).toString("hex")),
                );
            configService.get = jest.fn().mockReturnValue("http://localhost:3000");
            emailService.sendMagicLinkEmail = jest.fn().mockResolvedValue(undefined);

            // First request
            const result1 = await controller.requestTrustedContactRecovery(req);

            // Second request (should invalidate first)
            const result2 = await controller.requestTrustedContactRecovery(req);

            expect(result1.requestId).toBeDefined();
            expect(result2.requestId).toBeDefined();
            expect(result1.requestId).not.toBe(result2.requestId);
        });
    });
});
