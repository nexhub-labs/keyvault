import { Test, TestingModule } from '@nestjs/testing';
import { PasswordService } from './password.service';

describe('PasswordService', () => {
    let service: PasswordService;

    beforeEach(async () => {
        const module: TestingModule = await Test.createTestingModule({
            providers: [PasswordService],
        }).compile();

        service = module.get<PasswordService>(PasswordService);
    });

    it('should be defined', () => {
        expect(service).toBeDefined();
    });

    describe('generatePassword', () => {
        it('should generate a password of specified length', () => {
            const length = 16;
            const password = service.generatePassword(true, true, true, true, length);
            expect(password).toHaveLength(length);
        });

        it('should include uppercase letters when requested', () => {
            const password = service.generatePassword(true, false, false, false, 16);
            expect(password).toMatch(/[A-Z]/);
        });

        it('should include lowercase letters when requested', () => {
            const password = service.generatePassword(false, true, false, false, 16);
            expect(password).toMatch(/[a-z]/);
        });

        it('should include digits when requested', () => {
            const password = service.generatePassword(false, false, true, false, 16);
            expect(password).toMatch(/[0-9]/);
        });

        it('should include symbols when requested', () => {
            const password = service.generatePassword(false, false, false, true, 16);
            expect(password).toMatch(/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/);
        });

        it('should throw error if length is invalid', () => {
            expect(() => service.generatePassword(true, true, true, true, 7)).toThrow();
            // Assuming existing service handles max length check, or at least min length
        });

        it('should throw error if no character sets are selected', () => {
            expect(() => service.generatePassword(false, false, false, false, 12)).toThrow();
        });
    });
});
