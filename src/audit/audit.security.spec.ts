import { Test, TestingModule } from '@nestjs/testing';
import { AuditService } from './audit.service';
import { getModelToken } from '@nestjs/mongoose';
import { AuditLog } from '../schemas/audit-log.schema';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';

describe('AuditService Proof of Security (Tamper Detection)', () => {
    let service: AuditService;
    const mockAuditLogModel = {
        create: jest.fn().mockImplementation((dto) => Promise.resolve(dto)),
    };
    const mockConfigService = {
        get: jest.fn().mockReturnValue('test_secret'),
    };

    const logFilePath = path.join(process.cwd(), 'logs', 'security-audit.jsonl');

    beforeEach(async () => {
        if (fs.existsSync(logFilePath)) {
            fs.unlinkSync(logFilePath);
        }

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                AuditService,
                {
                    provide: getModelToken(AuditLog.name),
                    useValue: mockAuditLogModel,
                },
                {
                    provide: ConfigService,
                    useValue: mockConfigService,
                },
            ],
        }).compile();

        service = module.get<AuditService>(AuditService);
        await service.onModuleInit();
    });

    it('should detect manual tampering of a log entry', async () => {
        // 1. Generate valid chain
        await service.log({ userId: 'u1', action: 'ACT1' } as any);
        await service.log({ userId: 'u1', action: 'ACT2' } as any);
        await service.log({ userId: 'u1', action: 'ACT3' } as any);

        // Initial check
        const initialVerify = await service.verifyChain();
        expect(initialVerify.valid).toBe(true);

        // 2. Tamper with the file (e.g., change action name in the second log)
        const logs = fs.readFileSync(logFilePath, 'utf8').split('\n');
        const middleLog = JSON.parse(logs[1]);
        middleLog.action = 'TAMPERED_ACTION';
        logs[1] = JSON.stringify(middleLog);
        fs.writeFileSync(logFilePath, logs.join('\n'));

        // 3. Verify detects tampering
        const tamperVerify = await service.verifyChain();
        expect(tamperVerify.valid).toBe(false);
        expect(tamperVerify.message).toContain('Signature integrity violation');
    });

    it('should detect deletion of a log entry (breaking the chain)', async () => {
        await service.log({ userId: 'u1', action: 'ACT1' } as any);
        await service.log({ userId: 'u1', action: 'ACT2' } as any);
        await service.log({ userId: 'u1', action: 'ACT3' } as any);

        // Tamper by deleting the middle entry
        const logs = fs.readFileSync(logFilePath, 'utf8').split('\n');
        logs.splice(1, 1); // Delete ACT2
        fs.writeFileSync(logFilePath, logs.join('\n'));

        const tamperVerify = await service.verifyChain();
        expect(tamperVerify.valid).toBe(false);
        expect(tamperVerify.message).toContain('Previous signature mismatch');
    });
});
