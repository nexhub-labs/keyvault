import {
  Controller,
  Post,
  Get,
  Body,
  Req,
  Headers,
  UseGuards,
  UseInterceptors,
  ForbiddenException,
  Param,
} from "@nestjs/common";
import { ProjectsService } from "./projects.service";
import { CreateProjectDto } from "./dto/project.dto";
import { UpdateProjectDto } from "./dto/update-project.dto";
import {
  SupabaseAuthGuard,
  RequestWithUser,
} from "../security/supabase-auth.guard";
import { SecurityAudit } from "../audit/security-audit.decorator";
import { AuditInterceptor } from "../audit/audit.interceptor";
import { PricingService } from "../pricing/pricing.service";
import { TwoFactorGuard } from "../security/two-factor.guard";

@Controller("projects")
@UseGuards(SupabaseAuthGuard, TwoFactorGuard)
@UseInterceptors(AuditInterceptor)
export class ProjectsController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly pricingService: PricingService,
  ) {}

  @Post("create")
  @SecurityAudit({
    action: "PROJECT_CREATE",
    resourceType: "Project",
    severity: "INFO",
  })
  async createProject(
    @Req() req: RequestWithUser,
    @Headers("x-device-id") deviceId: string,
    @Body() createProjectDto: CreateProjectDto,
  ) {
    const userId = req.user.sub || req.user.id;
    await this.pricingService.validateDevice(userId, deviceId);

    if (
      !(await this.pricingService.canCreateProjectOfType(
        userId,
        createProjectDto.type,
      ))
    ) {
      throw new ForbiddenException(
        `Your current plan does not support more project creations. Please upgrade.`,
      );
    }

    return this.projectsService.createProject(userId, createProjectDto);
  }

  @Get("my-projects")
  @SecurityAudit({
    action: "PROJECT_VIEW_ALL",
    resourceType: "Project",
    severity: "INFO",
  })
  async getMyProjects(
    @Req() req: RequestWithUser,
    @Headers("x-device-id") deviceId: string,
  ) {
    const userId = req.user.sub || req.user.id;
    await this.pricingService.validateDevice(userId, deviceId);
    return this.projectsService.getMyProjects(userId);
  }

  @Post(":id/update") // Using POST to align with the rest of the codebase, but path indicates update
  @SecurityAudit({
    action: "PROJECT_UPDATE",
    resourceType: "Project",
    severity: "INFO",
  })
  async updateProject(
    @Req() req: RequestWithUser,
    @Headers("x-device-id") deviceId: string,
    @Body() updateProjectDto: UpdateProjectDto,
    @Param("id") projectId: string,
  ) {
    const userId = req.user.sub || req.user.id;
    await this.pricingService.validateDevice(userId, deviceId);
    return this.projectsService.updateProject(
      userId,
      projectId,
      updateProjectDto,
    );
  }
}
