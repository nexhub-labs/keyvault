import { Controller, Get, UseGuards, Req, ForbiddenException } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { SecurityHealthService, SecurityHealthReport } from './security-health.service';
import { PricingService } from '../pricing/pricing.service';
import { SupabaseAuthGuard, RequestWithUser } from '../security/supabase-auth.guard';

@ApiTags('security-health')
@Controller('security/health')
@UseGuards(SupabaseAuthGuard)
export class SecurityHealthController {
    constructor(
        private readonly securityHealthService: SecurityHealthService,
        private readonly pricingService: PricingService,
    ) { }

    @Get()
    @ApiOperation({ summary: 'Get Security Health Report' })
    @ApiResponse({ status: 200, description: 'Returns security health report.' })
    @ApiResponse({ status: 403, description: 'Feature not available on your plan.' })
    async getHealthReport(@Req() req: RequestWithUser): Promise<SecurityHealthReport> {
        const userId = req.user.id;

        // 1. Tier Enforcement
        const canAccess = await this.pricingService.canAccessSecurityHealth(userId);
        if (!canAccess) {
            throw new ForbiddenException('Security Health Audit is available on Individual plans and above.');
        }

        // 2. Generate Report
        return this.securityHealthService.generateReport(userId);
    }
}
