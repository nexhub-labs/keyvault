import {
    Injectable,
    CanActivate,
    ExecutionContext,
    ForbiddenException,
    Logger,
} from '@nestjs/common';
import { Reflector, ModuleRef } from '@nestjs/core';
import { TENANCY_ISOLATION_KEY, TenancyIsolationOptions } from './tenancy-isolation.decorator';
import { TeamsService } from '../teams/teams.service';
import { FamilyService } from '../family/family.service';
import { ProjectsService } from '../projects/projects.service';

@Injectable()
export class TenancyIsolationGuard implements CanActivate {
    private readonly logger = new Logger(TenancyIsolationGuard.name);

    constructor(
        private reflector: Reflector,
        private moduleRef: ModuleRef,
    ) { }

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const options = this.reflector.get<TenancyIsolationOptions>(
            TENANCY_ISOLATION_KEY,
            context.getHandler(),
        );

        if (!options) {
            return true;
        }

        const request = context.switchToHttp().getRequest();
        const user = request.user;
        const resourceId = request.params[options.idParam || 'id'] || request.body[options.idParam || 'id'];

        if (!user || !resourceId) {
            return false;
        }

        try {
            switch (options.resourceType) {
                case 'Team': {
                    const teamsService = this.moduleRef.get(TeamsService, { strict: false });
                    const teamMembers = await teamsService.getTeamMembers(resourceId, user.id);
                    return !!teamMembers;
                }

                case 'Family': {
                    const familyService = this.moduleRef.get(FamilyService, { strict: false });
                    const family = await familyService.getFamily(resourceId, user.id);
                    return !!family;
                }

                case 'Project': {
                    const projectsService = this.moduleRef.get(ProjectsService, { strict: false });
                    const project = await projectsService.getProjectById(resourceId, user.id);
                    return !!project;
                }

                default:
                    return true;
            }
        } catch (error) {
            this.logger.warn(`Tenancy violation attempt by ${user.id} on ${options.resourceType} ${resourceId}`);
            const message = error instanceof Error ? error.message : 'Access denied: Tenancy isolation violation';
            throw new ForbiddenException(message);
        }
    }
}
