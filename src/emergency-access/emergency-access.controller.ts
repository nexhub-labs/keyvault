import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Query,
  UseGuards,
  BadRequestException,
} from "@nestjs/common";
import { EmergencyAccessService } from "./emergency-access.service";
import { SupabaseAuthGuard } from "../security/supabase-auth.guard";
import { Public } from "../decorator/public.decorator";
import { User } from "../decorator/user.decorator";
import { User as UserType } from "@supabase/supabase-js";
import { PricingService } from "../pricing/pricing.service";
import { SecurityAudit } from "../audit/security-audit.decorator";
import { UseInterceptors, Req, Headers } from "@nestjs/common";
import { AuditInterceptor } from "../audit/audit.interceptor";
import { TwoFactorGuard } from "../security/two-factor.guard";

@Controller("emergency")
@UseGuards(SupabaseAuthGuard, TwoFactorGuard)
@UseInterceptors(AuditInterceptor)
export class EmergencyAccessController {
  constructor(
    private readonly emergencyService: EmergencyAccessService,
    private readonly pricingService: PricingService,
  ) {}

  @Post("request")
  @SecurityAudit({
    action: "EMERGENCY_ACCESS_INITIATE",
    resourceType: "EmergencyAccess",
    severity: "WARN",
  })
  async requestAccess(
    @User() user: UserType,
    @Headers("x-device-id") deviceId: string,
    @Body() body: { ownerId: string },
  ) {
    await this.pricingService.validateDevice(user.id, deviceId);
    // Here 'user' is the trusted contact initiating the request
    if (!user.email) {
      throw new BadRequestException(
        "User email is required for emergency access",
      );
    }
    return this.emergencyService.initiateRequest(body.ownerId, user.email);
  }

  @Get("status/:requestId")
  @SecurityAudit({
    action: "EMERGENCY_ACCESS_STATUS_VIEW",
    resourceType: "EmergencyAccess",
    severity: "INFO",
  })
  async getStatus(
    @User() user: UserType,
    @Headers("x-device-id") deviceId: string,
    @Param("requestId") requestId: string,
  ) {
    await this.pricingService.validateDevice(user.id, deviceId);
    return this.emergencyService.getStatus(requestId);
  }

  @Get("deny/:requestId")
  @Public()
  async verifyDenyRequest(@Param("requestId") requestId: string) {
    // Return info about why they are denying it
    return this.emergencyService.getStatus(requestId);
  }

  @Post("deny/:requestId")
  @Public()
  @SecurityAudit({
    action: "EMERGENCY_ACCESS_DENY",
    resourceType: "EmergencyAccess",
    severity: "WARN",
  })
  async denyRequest(
    @Param("requestId") requestId: string,
    @Query("token") token: string,
    @Body() body?: { reason?: string },
  ) {
    return this.emergencyService.denyRequest(requestId, token, body?.reason);
  }

  @Post("release/:requestId")
  @SecurityAudit({
    action: "EMERGENCY_ACCESS_GRANT",
    resourceType: "EmergencyAccess",
    severity: "CRITICAL",
  })
  async releaseShards(
    @User() user: UserType,
    @Headers("x-device-id") deviceId: string,
    @Param("requestId") requestId: string,
  ) {
    await this.pricingService.validateDevice(user.id, deviceId);
    return this.emergencyService.releaseShards(requestId);
  }
}
