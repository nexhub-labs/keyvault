import { Controller, Post, Get, Body, Req, Headers, UseGuards, UseInterceptors, ForbiddenException } from '@nestjs/common';
import { ProjectsService } from './projects.service';
import { CreateProjectDto } from './dto/project.dto';
import { SupabaseAuthGuard, RequestWithUser } from '../security/supabase-auth.guard';
import { SecurityAudit } from '../audit/security-audit.decorator';
import { AuditInterceptor } from '../audit/audit.interceptor';
import { PricingService } from '../pricing/pricing.service';

@Controller('projects')
@UseGuards(SupabaseAuthGuard)
@UseInterceptors(AuditInterceptor)
export class ProjectsController {
    constructor(
        private readonly projectsService: ProjectsService,
        private readonly pricingService: PricingService
    ) { }

    @Post('create')
    @SecurityAudit({ action: 'PROJECT_CREATE', resourceType: 'Project', severity: 'INFO' })
    async createProject(
        @Req() req: RequestWithUser,
        @Headers('x-device-id') deviceId: string,
        @Body() createProjectDto: CreateProjectDto
    ) {
        const userId = req.user.sub || req.user.id;
        await this.pricingService.validateDevice(userId, deviceId);

        if (!(await this.pricingService.canCreateProjects(userId))) {
            throw new ForbiddenException('Your current plan does not support creating projects. Please upgrade.');
        }

        return this.projectsService.createProject(userId, createProjectDto);
    }

    @Get('my-projects')
    @SecurityAudit({ action: 'PROJECT_VIEW_ALL', resourceType: 'Project', severity: 'INFO' })
    async getMyProjects(
        @Req() req: RequestWithUser,
        @Headers('x-device-id') deviceId: string
    ) {
        const userId = req.user.sub || req.user.id;
        await this.pricingService.validateDevice(userId, deviceId);
        return this.projectsService.getMyProjects(userId);
    }
}
