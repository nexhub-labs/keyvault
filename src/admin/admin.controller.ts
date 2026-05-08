import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
  Header,
  BadRequestException,
  ForbiddenException,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiHeader } from "@nestjs/swagger";
import { AdminService } from "./admin.service";
import { GlobalAdminGuard } from "../security/global-admin.guard";
import {
  SupabaseAuthGuard,
  RequestWithUser,
} from "../security/supabase-auth.guard";
import { AuthService } from "../auth/auth.service";
import { ApiKeyService } from "../security/api-key.service";
import { Throttle } from "@nestjs/throttler";

@ApiTags("admin")
@Controller("admin")
@UseGuards(SupabaseAuthGuard, GlobalAdminGuard)
@ApiHeader({
  name: "x-admin-secret",
  description: "Mandatory Admin Secret Key",
})
@ApiHeader({
  name: "x-admin-elevation-token",
  description: "Short-lived elevation token obtained from POST /auth/admin/step-up",
})
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly authService: AuthService,
    private readonly apiKeyService: ApiKeyService,
  ) {}

  @Get("stats")
  @ApiOperation({ summary: "Get platform-wide statistics" })
  async getStats(@Req() req: RequestWithUser) {
    this.adminService.logCriticalAction(req.user.id, "VIEW_SYSTEM_STATS");
    return this.adminService.getSystemStats();
  }

  @Get("stats/security")
  @ApiOperation({ summary: "Get security and migration statistics" })
  async getSecurityStats(@Req() req: RequestWithUser) {
    this.adminService.logCriticalAction(req.user.id, "VIEW_SECURITY_STATS");
    return this.adminService.getSecurityStats();
  }

  @Post("system/maintenance")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60 } })
  @ApiOperation({ summary: "Toggle global maintenance mode" })
  async toggleMaintenance(
    @Req() req: RequestWithUser,
    @Body() body: { enabled: boolean; otpToken: string },
  ) {
    // Role check: PLATFORM_ADMIN or SUPERADMIN
    const role = await this.adminService.getAdminRole(req.user.id);
    if (role !== "SUPERADMIN" && role !== "PLATFORM_ADMIN") {
      this.adminService.logCriticalAction(
        req.user.id,
        "UNAUTHORIZED_ROLE_ACTION",
        { action: "TOGGLE_MAINTENANCE" },
      );
      throw new ForbiddenException("Insufficient role level for this action.");
    }

    // 1. Mandatory Fresh TOTP check
    if (!body.otpToken) {
      throw new BadRequestException(
        "Maintenance mode toggle requires a fresh TOTP code.",
      );
    }

    const isOtpValid = await this.authService.verify2FAToken(
      req.user.id,
      body.otpToken,
    );
    if (!isOtpValid) {
      throw new ForbiddenException(
        "Invalid or expired 2FA code. Please try again.",
      );
    }

    // 2. Perform action
    await this.adminService.setMaintenanceMode(body.enabled, req.user.id);

    this.adminService.logCriticalAction(
      req.user.id,
      `SYSTEM_MAINTENANCE_${body.enabled ? "ENABLED" : "DISABLED"}`,
    );

    return {
      message: `Maintenance mode ${body.enabled ? "enabled" : "disabled"}`,
    };
  }

  @Post("security/revoke-sessions")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60 } })
  @ApiOperation({ summary: "Revoke all active user sessions platform-wide" })
  async revokeAllSessions(
    @Req() req: RequestWithUser,
    @Body() body: { otpToken: string },
  ) {
    // Role check: SUPERADMIN only
    const role = await this.adminService.getAdminRole(req.user.id);
    if (role !== "SUPERADMIN") {
      this.adminService.logCriticalAction(
        req.user.id,
        "UNAUTHORIZED_ROLE_ACTION",
        { action: "MASS_REVOCATION" },
      );
      throw new ForbiddenException(
        "Only SUPERADMIN can perform platform-wide revocation.",
      );
    }

    // 1. Mandatory Fresh TOTP check
    if (!body.otpToken) {
      throw new BadRequestException(
        "Mass revocation requires a fresh TOTP code.",
      );
    }

    const isOtpValid = await this.authService.verify2FAToken(
      req.user.id,
      body.otpToken,
    );
    if (!isOtpValid) {
      throw new ForbiddenException(
        "Invalid or expired 2FA code. Please try again.",
      );
    }

    // 2. Perform action
    const result = await this.authService.revokeAllSessionsPlatformWide();

    this.adminService.logCriticalAction(req.user.id, "MASS_SESSION_REVOCATION");

    return {
      message:
        "Emergency command completed: Sessions revoked for all platform users.",
      details: result,
    };
  }

  @Post("security/rotate-token")
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store, no-cache, must-revalidate")
  @Header("Pragma", "no-cache")
  @ApiOperation({ summary: "Rotate the SUPERADMIN_SECRET_KEY" })
  async rotateToken(
    @Req() req: RequestWithUser,
    @Body() body: { otpToken: string },
  ) {
    // Role check: SUPERADMIN only
    const role = await this.adminService.getAdminRole(req.user.id);
    if (role !== "SUPERADMIN") {
      this.adminService.logCriticalAction(
        req.user.id,
        "UNAUTHORIZED_ROLE_ACTION",
        { action: "TOKEN_ROTATION" },
      );
      throw new ForbiddenException(
        "Only SUPERADMIN can rotate the secret key.",
      );
    }

    // 1. Mandatory Fresh TOTP check
    if (!body.otpToken) {
      throw new BadRequestException(
        "Token rotation requires a fresh TOTP code.",
      );
    }

    const isOtpValid = await this.authService.verify2FAToken(
      req.user.id,
      body.otpToken,
    );
    if (!isOtpValid) {
      throw new ForbiddenException(
        "Invalid or expired 2FA code. Please try again.",
      );
    }

    // 2. Perform action
    const newToken = await this.adminService.rotateAdminToken(req.user.id);

    this.adminService.logCriticalAction(req.user.id, "ADMIN_TOKEN_ROTATION");

    return {
      message:
        "Token rotation successful. The old key will remain valid for 5 minutes as a grace period.",
      secret: newToken,
      instructions:
        "Store this key securely. It will NEVER be shown again. Modern browsers will not cache this response.",
    };
  }

  // ─────────────────────────────────────────────────────────────
  // SYSTEM API KEY MANAGEMENT
  // ─────────────────────────────────────────────────────────────

  @Post("api-keys/rotate-server")
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store, no-cache, must-revalidate")
  @Header("Pragma", "no-cache")
  @Throttle({ default: { limit: 3, ttl: 60000 } })
  @ApiOperation({
    summary:
      "Rotate the system API key (x-api-key). Immediate hard block on old key.",
  })
  async rotateServerApiKey(
    @Req() req: RequestWithUser,
    @Body() body: { otpToken: string },
  ) {
    // Role check: SUPERADMIN only
    const role = await this.adminService.getAdminRole(req.user.id);
    if (role !== "SUPERADMIN") {
      this.adminService.logCriticalAction(
        req.user.id,
        "UNAUTHORIZED_ROLE_ACTION",
        { action: "API_KEY_ROTATION" },
      );
      throw new ForbiddenException(
        "Only SUPERADMIN can rotate the system API key.",
      );
    }

    // 1. Mandatory Fresh TOTP check
    if (!body.otpToken) {
      throw new BadRequestException(
        "API key rotation requires a fresh TOTP code.",
      );
    }

    const isOtpValid = await this.authService.verify2FAToken(
      req.user.id,
      body.otpToken,
    );
    if (!isOtpValid) {
      throw new ForbiddenException(
        "Invalid or expired 2FA code. Please try again.",
      );
    }

    // 2. Rotate the key
    const { rawKey, prefix } = await this.apiKeyService.rotateSystemKey();

    this.adminService.logCriticalAction(
      req.user.id,
      "SYSTEM_API_KEY_ROTATION",
      { newPrefix: prefix },
    );

    return {
      message:
        "System API key rotated. All clients using the old key are now BLOCKED.",
      apiKey: rawKey,
      prefix,
      instructions: [
        "1. Update X_API_KEY in backend .env file with this new key.",
        "2. Update the key in all server-to-server clients (ksm-server, admin scripts).",
        "3. Restart/redeploy all services.",
        "The old key is DEAD. This key will NEVER be shown again.",
      ],
    };
  }

  @Get("api-keys/system-status")
  @ApiOperation({ summary: "Get system API key status and metadata" })
  async getSystemApiKeyStatus(@Req() req: RequestWithUser) {
    this.adminService.logCriticalAction(
      req.user.id,
      "VIEW_SYSTEM_API_KEY_STATUS",
    );
    const status = await this.apiKeyService.getSystemKeyStatus();
    return { systemKey: status };
  }
}
