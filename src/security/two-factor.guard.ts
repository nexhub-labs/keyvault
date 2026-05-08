import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ForbiddenException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { IS_PUBLIC_KEY } from "../decorator/public.decorator";
import { RecoveryService } from "../recovery/recovery.service";

/**
 * TwoFactorGuard
 * Enforces mandatory 2FA for all users who have completed Master Key Setup.
 * If a user has a vault but 2FA is disabled, all non-auth/non-public routes are blocked.
 */
@Injectable()
export class TwoFactorGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private recoveryService: RecoveryService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // 1. Check if the route is public
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;

    // SupabaseAuthGuard must run before this to populate request.user
    if (!user) {
      return false;
    }

    // 2. Check if this is an "Onboarding" or "Setup" route that should be exempted
    // Endpoints like /auth/setup-master, /auth/setup-contacts, /auth/2fa/setup, /auth/2fa/activate
    // must be accessible even without 2FA enabled.
    const path = request.url;
    const onboardingPaths = [
      "/auth/setup-master",
      "/auth/setup-contacts",
      "/auth/2fa/setup",
      "/auth/2fa/activate",
      "/auth/master-status",
      "/auth/logout",
      "/auth/recover/initiate-2fa-reset",
      "/auth/recover/reset-2fa",
      "/keyvault/store",
      "/keyvault/update",
    ];

    if (onboardingPaths.some((p) => path.startsWith(p))) {
      return true;
    }

    // 3. Enforce 2FA for users with initialized Master Keys
    const userKeys = await this.recoveryService.getUserKeys(user.id);

    // If no master setup yet, they are still in onboarding phase 1-3
    if (!userKeys) {
      return true;
    }

    // If master setup exists, 2FA MUST be enabled
    if (!userKeys.twoFactorEnabled) {
      throw new ForbiddenException({
        error: "TwoFactorRequired",
        message:
          "You must enable Two-Factor Authentication to access this resource.",
      });
    }

    return true;
  }
}
