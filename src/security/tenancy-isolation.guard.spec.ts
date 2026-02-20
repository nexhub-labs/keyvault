import { Test, TestingModule } from '@nestjs/testing';
import { TenancyIsolationGuard } from './tenancy-isolation.guard';
import { Reflector, ModuleRef } from '@nestjs/core';
import { TeamsService } from '../teams/teams.service';
import { FamilyService } from '../family/family.service';
import { ProjectsService } from '../projects/projects.service';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';

describe('TenancyIsolationGuard', () => {
    let guard: TenancyIsolationGuard;
    let moduleRef: ModuleRef;

    const mockTeamsService = {
        getTeamMembers: jest.fn(),
    };
    const mockFamilyService = {
        getFamily: jest.fn(),
    };
    const mockProjectsService = {
        getProjectById: jest.fn(),
    };

    beforeEach(async () => {
        const module: TestingModule = await Test.createTestingModule({
            providers: [
                TenancyIsolationGuard,
                { provide: Reflector, useValue: new Reflector() },
                {
                    provide: ModuleRef,
                    useValue: {
                        get: jest.fn((token) => {
                            if (token === TeamsService) return mockTeamsService;
                            if (token === FamilyService) return mockFamilyService;
                            if (token === ProjectsService) return mockProjectsService;
                        }),
                    },
                },
            ],
        }).compile();

        guard = module.get<TenancyIsolationGuard>(TenancyIsolationGuard);
        moduleRef = module.get<ModuleRef>(ModuleRef);
    });

    it('should allow access if user is a member of the team', async () => {
        mockTeamsService.getTeamMembers.mockResolvedValue([{ userId: 'u1' }]);

        const context = {
            getHandler: () => ({}),
            switchToHttp: () => ({
                getRequest: () => ({
                    user: { id: 'u1' },
                    params: { id: 't1' },
                }),
            }),
        } as any;

        jest.spyOn(guard['reflector'], 'get').mockReturnValue({ resourceType: 'Team' });

        const result = await guard.canActivate(context);
        expect(result).toBe(true);
    });

    it('should deny access if user is NOT a member of the team', async () => {
        mockTeamsService.getTeamMembers.mockImplementation(() => { throw new Error('Access denied'); });

        const context = {
            getHandler: () => ({}),
            switchToHttp: () => ({
                getRequest: () => ({
                    user: { id: 'u2' },
                    params: { id: 't1' },
                }),
            }),
        } as any;

        jest.spyOn(guard['reflector'], 'get').mockReturnValue({ resourceType: 'Team' });

        await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
    });

    it('should allow access if user has access to the project', async () => {
        mockProjectsService.getProjectById.mockResolvedValue({ id: 'p1' });

        const context = {
            getHandler: () => ({}),
            switchToHttp: () => ({
                getRequest: () => ({
                    user: { id: 'u1' },
                    params: { id: 'p1' },
                }),
            }),
        } as any;

        jest.spyOn(guard['reflector'], 'get').mockReturnValue({ resourceType: 'Project' });

        const result = await guard.canActivate(context);
        expect(result).toBe(true);
    });
});
