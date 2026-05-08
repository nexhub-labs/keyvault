import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FamilyService } from "./family.service";
import { SupabaseAuthGuard } from "../security/supabase-auth.guard";
import { User as UserType } from "@supabase/supabase-js";
import { User } from "../decorator/user.decorator";
import { SecurityAudit } from "../audit/security-audit.decorator";
import { AuditInterceptor } from "../audit/audit.interceptor";
import { TenancyIsolation } from "../security/tenancy-isolation.decorator";
import { TenancyIsolationGuard } from "../security/tenancy-isolation.guard";
import { TwoFactorGuard } from "../security/two-factor.guard";

@Controller("family")
@UseGuards(SupabaseAuthGuard, TwoFactorGuard, TenancyIsolationGuard)
@UseInterceptors(AuditInterceptor)
export class FamilyController {
  constructor(private readonly familyService: FamilyService) {}

  @Post("create")
  @SecurityAudit({
    action: "FAMILY_CREATE",
    resourceType: "Family",
    severity: "INFO",
  })
  async createFamily(@User() user: UserType, @Body("name") name: string) {
    return this.familyService.createFamily(user.id, name);
  }

  @Get("my")
  async getMyFamilies(@User() user: UserType) {
    return this.familyService.getMyFamilies(user.id);
  }

  @Get(":id")
  @TenancyIsolation({ resourceType: "Family" })
  async getFamily(@Param("id") id: string, @User() user: UserType) {
    return this.familyService.getFamily(id, user.id);
  }

  @Post(":id/invite")
  @TenancyIsolation({ resourceType: "Family" })
  @SecurityAudit({
    action: "FAMILY_MEMBER_INVITE",
    resourceType: "Family",
    severity: "WARN",
  })
  async inviteMember(
    @Param("id") id: string,
    @User() user: UserType,
    @Body("email") email: string,
  ) {
    return this.familyService.inviteMember(id, user.id, email);
  }

  @Post(":id/accept")
  async acceptInvitation(
    @Param("id") id: string,
    @User() user: UserType,
    @Body("code") code: string,
  ) {
    return this.familyService.acceptInvitation(id, user.id, code);
  }

  @Get(":id/key")
  @TenancyIsolation({ resourceType: "Family" })
  async getFamilyKey(@Param("id") id: string, @User() user: UserType) {
    return this.familyService.getFamilyKey(id, user.id);
  }

  @Post(":id/key")
  @TenancyIsolation({ resourceType: "Family" })
  @SecurityAudit({
    action: "FAMILY_KEY_STORE",
    resourceType: "FamilyKey",
    severity: "WARN",
  })
  async storeFamilyKey(
    @Param("id") id: string,
    @User() user: UserType,
    @Body() data: { encryptedFamilyKey: string; iv: string },
  ) {
    return this.familyService.storeFamilyKey(id, user.id, data);
  }
}
