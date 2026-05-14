import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ForbiddenException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { IS_PUBLIC_KEY } from "../decorator/public.decorator";
import { SKIP_TWO_FACTOR_KEY } from "../decorator/skip-two-factor.decorator";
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
    // 1. Check if the route is public or explicitly exempted from 2FA
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const skipTwoFactor = this.reflector.getAllAndOverride<boolean>(SKIP_TWO_FACTOR_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skipTwoFactor) return true;

    const request = context.switchToHttp().getRequest();
    const user = request.user;

    // SupabaseAuthGuard must run before this to populate request.user
    if (!user) return false;

    // 2. Enforce 2FA for users with initialized Master Keys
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
