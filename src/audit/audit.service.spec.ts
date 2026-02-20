import { Test, TestingModule } from '@nestjs/testing';
import { AuditService } from './audit.service';
import { getModelToken } from '@nestjs/mongoose';
import { AuditLog } from '../schemas/audit-log.schema';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';

describe('AuditService HMAC Chaining', () => {
    let service: AuditService;
    const mockAuditLogModel = {
        create: jest.fn().mockImplementation((dto) => Promise.resolve(dto)),
    };
    const mockConfigService = {
        get: jest.fn().mockReturnValue('test_secret'),
    };

    const logFilePath = path.join(process.cwd(), 'logs', 'security-audit.jsonl');

    beforeEach(async () => {
        // Cleanup log file before test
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

    it('should create a valid signature chain across multiple logs', async () => {
        const entry1 = { userId: 'user1', action: 'TEST_ACTION_1', resourceId: 'res1', resourceType: 'Test', status: 'SUCCESS', severity: 'INFO', actorType: 'USER', ipAddress: '127.0.0.1', userAgent: 'test' };
        const entry2 = { userId: 'user2', action: 'TEST_ACTION_2', resourceId: 'res2', resourceType: 'Test', status: 'SUCCESS', severity: 'INFO', actorType: 'USER', ipAddress: '127.0.0.1', userAgent: 'test' };

        await service.log(entry1 as any);
        await service.log(entry2 as any);

        const logLines = fs.readFileSync(logFilePath, 'utf8').trim().split('\n');
        expect(logLines.length).toBe(2);

        const log1 = JSON.parse(logLines[0]);
        const log2 = JSON.parse(logLines[1]);

        // Check first log previousSignature is genesis
        expect(log1.previousSignature).toBe('0'.repeat(64));

        // Check second log previousSignature matches first log signature
        expect(log2.previousSignature).toBe(log1.signature);

        // Check signatures are unique
        expect(log1.signature).not.toBe(log2.signature);
    });
});
