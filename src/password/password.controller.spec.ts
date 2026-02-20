import { Test, TestingModule } from '@nestjs/testing';
import { PasswordController } from './password.controller';
import { PasswordService } from './password.service';
import { AppService } from '../app.service';
import { HttpException } from '@nestjs/common';
import { APIGuard } from '../../guards/api.guard';
import { SupabaseAuthGuard } from '../../guards/supabase-auth.guard';

// Mock guard that always allows access
const mockGuard = { canActivate: () => true };

describe('PasswordController', () => {
    let controller: PasswordController;
    let passwordService: PasswordService;
    let appService: AppService;

    beforeEach(async () => {
        const module: TestingModule = await Test.createTestingModule({
            controllers: [PasswordController],
            providers: [
                {
                    provide: PasswordService,
                    useValue: {
                        generatePassword: jest.fn().mockReturnValue('mockedPassword'),
                    },
                },
                {
                    provide: AppService,
                    useValue: {
                        createPW: jest.fn(),
                        findPW: jest.fn(),
                        viewDB: jest.fn(),
                    },
                },
            ],
        })
            .overrideGuard(APIGuard)
            .useValue(mockGuard)
            .overrideGuard(SupabaseAuthGuard)
            .useValue(mockGuard)
            .compile();

        controller = module.get<PasswordController>(PasswordController);
        passwordService = module.get<PasswordService>(PasswordService);
        appService = module.get<AppService>(AppService);
    });

    it('should be defined', () => {
        expect(controller).toBeDefined();
    });

    describe('generate', () => {
        it('should return a generated password', async () => {
            const dto = {
                includeUppercase: true,
                includeLowercase: true,
                includeDigits: true,
                includeSymbols: true,
                length: 12,
            };
            const result = await controller.generate(dto);
            expect(result).toEqual({ password: 'mockedPassword' });
            expect(passwordService.generatePassword).toHaveBeenCalledWith(
                true, true, true, true, 12
            );
        });
    });

    describe('storeEncryptedPassword', () => {
        it('should store password successfully', async () => {
            const req = { user: { id: 'user1' } };
            const body = { encryptedData: 'data', iv: 'iv', keyName: 'key' };

            await controller.storeEncryptedPassword(req, body);

            expect(appService.createPW).toHaveBeenCalledWith({
                userId: 'user1',
                keyName: 'key',
                encryptedData: 'data',
                iv: 'iv',
                algorithm: 'aes-256-gcm',
            });
        });

        it('should throw error if missing fields', async () => {
            const req = { user: { id: 'user1' } };
            const body = { encryptedData: '', iv: 'iv', keyName: 'key' };
            await expect(controller.storeEncryptedPassword(req, body)).rejects.toThrow(HttpException);
        });
    });

    describe('retrievePassword', () => {
        it('should retrieve password if exists', async () => {
            const req = { user: { id: 'user1' } };
            const body = { keyName: 'key' };
            jest.spyOn(appService, 'findPW').mockResolvedValue({
                encryptedData: 'data',
                iv: 'iv',
                algorithm: 'algo'
            } as any);

            const result = await controller.retrievePassword(req, body);

            expect(result).toEqual({
                encryptedData: 'data',
                iv: 'iv',
                algorithm: 'algo'
            });
        });

        it('should throw 404 if not found', async () => {
            const req = { user: { id: 'user1' } };
            const body = { keyName: 'key' };
            jest.spyOn(appService, 'findPW').mockResolvedValue(null);

            await expect(controller.retrievePassword(req, body)).rejects.toThrow(HttpException);
        });
    });
});
