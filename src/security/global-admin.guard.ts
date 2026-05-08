import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from "@nestjs/common";
import { AdminService } from "../admin/admin.service";
import { AuthService } from "../auth/auth.service";
import { RequestWithUser } from "./supabase-auth.guard";

@Injectable()
export class GlobalAdminGuard implements CanActivate {
  constructor(
    private readonly adminService: AdminService,
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const user = request.user;

    if (!user) {
      throw new UnauthorizedException("Authentication required");
    }

    // 0. Step-Up Elevation Token Check
    // The client must first call POST /auth/admin/step-up with a valid TOTP to obtain
    // a short-lived elevation token (15 min), then include it on every admin request.
    // This is true step-up auth: independent of JWT age, requires fresh 2FA proof.
    const elevationToken = request.headers["x-admin-elevation-token"] as string;
    const isElevated = elevationToken
      ? await this.authService.validateAdminElevation(elevationToken, user.id)
      : false;

    if (!isElevated) {
      throw new ForbiddenException(
        "Admin access requires a valid elevation token. Call POST /auth/admin/step-up first.",
      );
    }

    // 1. Mandatory 2FA Check
    const is2FAEnabled = await this.authService.is2FAEnabled(user.id);
    if (!is2FAEnabled) {
      throw new ForbiddenException(
        "Admin access requires Two-Factor Authentication to be enabled.",
      );
    }

    // 2. Database Role Check
    const isAdmin = await this.adminService.isAdmin(user.id);
    if (!isAdmin) {
      throw new ForbiddenException(
        "You do not have administrative privileges.",
      );
    }

    // 3. Secret Token Validation (X-Admin-Secret header)
    const adminToken = request.headers["x-admin-secret"] as string;
    if (
      !adminToken ||
      !(await this.adminService.validateSecretToken(adminToken))
    ) {
      throw new ForbiddenException("Invalid or missing Admin Secret Key.");
    }

    // 4. Hardened IP Allowlisting (Layer 4)
    const admin = await this.adminService.getAdmin(user.id);
    if (admin && admin.allowedIps && admin.allowedIps.length > 0) {
      // Use Express-computed request.ip which respects the 'trust proxy' setting
      // configured in app.setup.ts. This safely uses only the proxy-appended IP,
      // preventing X-Forwarded-For spoofing by untrusted clients.
      let incomingIp: string | undefined = request.ip || request.socket.remoteAddress;

      // Normalize IPv4-mapped IPv6 (e.g., ::ffff:1.2.3.4 → 1.2.3.4)
      if (incomingIp && incomingIp.startsWith("::ffff:")) {
        incomingIp = incomingIp.substring(7);
      }

      if (!incomingIp || !admin.allowedIps.includes(incomingIp)) {
        this.adminService.logCriticalAction(
          user.id,
          "UNAUTHORIZED_IP_ADMIN_ATTEMPT",
          { attemptedIp: incomingIp },
        );
        throw new ForbiddenException(
          `Access denied from untrusted IP: ${incomingIp || "Unknown"}`,
        );
      }
    }

    // Update last active
    await this.adminService.updateLastActive(user.id);

    return true;
  }
}
