import {
  Controller,
  Get,
  Query,
  UseGuards,
  Req,
  ForbiddenException,
  UseInterceptors,
  Post,
  Body,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse } from "@nestjs/swagger";
import { AuditService } from "./audit.service";
import { AuditLogFilterDto } from "./dto/audit-log-filter.dto";
import { PricingService } from "../pricing/pricing.service";
import { TeamsService } from "../teams/teams.service";
import { AuditInterceptor } from "./audit.interceptor";
import { SecurityAudit } from "./security-audit.decorator";
import {
  SupabaseAuthGuard,
  RequestWithUser,
} from "../security/supabase-auth.guard";
import { TwoFactorGuard } from "../security/two-factor.guard";
import { AuditLog } from "src/schemas/audit-log.schema";

@ApiTags("audit")
@Controller("audit")
@UseGuards(SupabaseAuthGuard, TwoFactorGuard)
@UseInterceptors(AuditInterceptor)
export class AuditController {
  constructor(
    private readonly auditService: AuditService,
    private readonly pricingService: PricingService,
    private readonly teamsService: TeamsService,
  ) {}

  @Get("logs")
  @ApiOperation({ summary: "Retrieve security audit logs (Teams only)" })
  @ApiResponse({ status: 200, description: "Returns paginated audit logs." })
  @ApiResponse({
    status: 403,
    description: "Access denied (Tier or Role restriction).",
  })
  @SecurityAudit({
    action: "AUDIT_LOG_VIEW",
    resourceType: "System",
    severity: "WARN",
  })
  async getLogs(
    @Req() req: RequestWithUser,
    @Query() filter: AuditLogFilterDto,
  ) {
    const userId = req.user.id;

    // 1. Tier Check: Must be on 'Team' tier
    const subscription = await this.pricingService.getUserSubscription(userId);
    const tier = subscription.tier;
    if (tier !== "team") {
      throw new ForbiddenException(
        "Audit log access is restricted to the Team plan.",
      );
    }

    // 2. Role Check: Must be an Owner or Admin of at least one team
    const myTeams = await this.teamsService.getMyTeams(userId);

    // Filter teams where user has administrative privileges
    const adminTeams = myTeams.filter((team) => {
      const member = team.members.find((m) => m.userId === userId);
      return member && ["OWNER", "ADMIN"].includes(member.role);
    });

    if (adminTeams.length === 0) {
      throw new ForbiddenException(
        "You must be an Admin or Owner of a team to view audit logs.",
      );
    }

    // 3. Tenancy Scope
    // Restrict the query to only return logs for teams the user administers
    // This prevents an admin of Team A from seeing logs of Team B (if they were somehow able to ask)
    const allowedTeamIds = adminTeams.map((t) => t.id);

    // Inject the restriction into the filter (internal property)
    filter.allowedTeamIds = allowedTeamIds;

    return this.auditService.getLogs(filter);
  }

  @Post("log")
  @ApiOperation({ summary: "Create a manual security audit log entry" })
  @SecurityAudit({
    action: "MANUAL_SECURITY_LOG",
    resourceType: "System",
    severity: "INFO",
  })
  async createLog(
    @Req() req: RequestWithUser,
    @Body() body: Partial<AuditLog>,
  ) {
    const userId = req.user.id;

    // Ensure the userId in the log matches the authenticated user
    const entry = {
      ...body,
      userId,
      actorType: "USER" as const,
    };

    await this.auditService.log(entry);
    return { message: "Audit log recorded" };
  }
}
