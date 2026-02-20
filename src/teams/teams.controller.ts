import { Controller, Post, Get, Body, UseGuards, Param, UseInterceptors, Headers } from '@nestjs/common';
import { TeamsService } from './teams.service';
import { CreateTeamDto, InviteMemberDto } from './dto/team.dto';
import { SupabaseAuthGuard } from '../security/supabase-auth.guard';
import { User as UserType } from '@supabase/supabase-js';
import { User } from '../decorator/user.decorator';
import { SecurityAudit } from '../audit/security-audit.decorator';
import { AuditInterceptor } from '../audit/audit.interceptor';
import { TenancyIsolation } from '../security/tenancy-isolation.decorator';
import { TenancyIsolationGuard } from '../security/tenancy-isolation.guard';
import { PricingService } from '../pricing/pricing.service';

@Controller('teams')
@UseGuards(SupabaseAuthGuard, TenancyIsolationGuard)
@UseInterceptors(AuditInterceptor)
export class TeamsController {
    constructor(
        private readonly teamsService: TeamsService,
        private readonly pricingService: PricingService
    ) { }

    @Post('create')
    @SecurityAudit({ action: 'TEAM_CREATE', resourceType: 'Team', severity: 'INFO' })
    async createTeam(
        @User() user: UserType,
        @Headers('x-device-id') deviceId: string,
        @Body() createTeamDto: CreateTeamDto
    ) {
        await this.pricingService.validateDevice(user.id, deviceId);
        return this.teamsService.createTeam(user.id, createTeamDto.name);
    }

    @Get('my-teams')
    @SecurityAudit({ action: 'TEAM_VIEW_ALL', resourceType: 'Team', severity: 'INFO' })
    async getMyTeams(
        @User() user: UserType,
        @Headers('x-device-id') deviceId: string
    ) {
        await this.pricingService.validateDevice(user.id, deviceId);
        return this.teamsService.getMyTeams(user.id);
    }

    @Post(':id/invite')
    @TenancyIsolation({ resourceType: 'Team' })
    @SecurityAudit({ action: 'TEAM_MEMBER_INVITE', resourceType: 'Team', severity: 'WARN' })
    async inviteMember(
        @User() user: UserType,
        @Headers('x-device-id') deviceId: string,
        @Param('id') teamId: string,
        @Body() inviteMemberDto: InviteMemberDto
    ) {
        await this.pricingService.validateDevice(user.id, deviceId);
        return this.teamsService.inviteMember(
            teamId,
            user.id,
            inviteMemberDto.email,
            inviteMemberDto.role
        );
    }

    @Post(':id/accept')
    @SecurityAudit({ action: 'TEAM_INVITE_ACCEPT', resourceType: 'Team', severity: 'INFO' })
    async acceptInvitation(
        @User() user: UserType,
        @Headers('x-device-id') deviceId: string,
        @Param('id') teamId: string,
        @Body() body: { code: string }
    ) {
        await this.pricingService.validateDevice(user.id, deviceId);
        return this.teamsService.acceptInvitation(teamId, user.id, body.code);
    }

    @Get(':id/members')
    @TenancyIsolation({ resourceType: 'Team' })
    @SecurityAudit({ action: 'TEAM_MEMBER_VIEW', resourceType: 'Team', severity: 'INFO' })
    async getTeamMembers(
        @User() user: UserType,
        @Headers('x-device-id') deviceId: string,
        @Param('id') teamId: string
    ) {
        await this.pricingService.validateDevice(user.id, deviceId);
        return this.teamsService.getTeamMembers(teamId, user.id);
    }

    @Post(':id/key')
    @TenancyIsolation({ resourceType: 'Team' })
    @SecurityAudit({ action: 'TEAM_KEY_STORE', resourceType: 'TeamKey', severity: 'WARN' })
    async storeTeamKey(
        @User() user: UserType,
        @Headers('x-device-id') deviceId: string,
        @Param('id') teamId: string,
        @Body() body: { encryptedTeamKey: string; iv: string; keyVersion?: number; userId?: string }
    ) {
        await this.pricingService.validateDevice(user.id, deviceId);
        const targetUserId = body.userId || user.id;
        return this.teamsService.storeTeamKey(teamId, user.id, targetUserId, body);
    }

    @Get(':id/key')
    @TenancyIsolation({ resourceType: 'Team' })
    @SecurityAudit({ action: 'TEAM_KEY_RETRIEVE', resourceType: 'TeamKey', severity: 'INFO' })
    async getTeamKey(
        @User() user: UserType,
        @Headers('x-device-id') deviceId: string,
        @Param('id') teamId: string
    ) {
        await this.pricingService.validateDevice(user.id, deviceId);
        return this.teamsService.getTeamKey(teamId, user.id);
    }

    @Get(':id/public-keys')
    @TenancyIsolation({ resourceType: 'Team' })
    @SecurityAudit({ action: 'TEAM_PUBLIC_KEYS_VIEW', resourceType: 'Team', severity: 'INFO' })
    async getPublicKeys(
        @User() user: UserType,
        @Headers('x-device-id') deviceId: string,
        @Param('id') teamId: string
    ) {
        await this.pricingService.validateDevice(user.id, deviceId);
        return this.teamsService.getTeamPublicKeys(teamId, user.id);
    }

    @Post(':id/policies')
    @TenancyIsolation({ resourceType: 'Team' })
    @SecurityAudit({ action: 'TEAM_POLICY_UPDATE', resourceType: 'Team', severity: 'WARN' })
    async updatePolicies(
        @User() user: UserType,
        @Param('id') teamId: string,
        @Body() body: { require2FA?: boolean; requireStrongPasswords?: boolean }
    ) {
        return this.teamsService.updatePolicies(teamId, user.id, body);
    }
}
