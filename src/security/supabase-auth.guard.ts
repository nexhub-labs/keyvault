import {
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  Logger,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { Reflector } from "@nestjs/core";
import { IS_PUBLIC_KEY } from "../decorator/public.decorator";
import { Request } from "express";

export interface RequestWithUser extends Request {
  user: {
    id: string;
    email: string;
    sub?: string;
    aud?: string;
    role?: string;
    iat?: number;
    app_metadata?: Record<string, unknown>;
    user_metadata?: Record<string, unknown>;
    created_at?: string;
  };
}

@Injectable()
export class SupabaseAuthGuard extends AuthGuard("jwt") {
  private readonly logger = new Logger(SupabaseAuthGuard.name);

  constructor(private readonly reflector: Reflector) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // 1. Check for @Public() decorator (Optimization for Scale)
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // 2. Early return for public routes with NO token to avoid Passport noise logs
    const request = context.switchToHttp().getRequest();
    if (isPublic && !request.headers.authorization) {
      return true;
    }

    try {
      // 3. Passport AuthGuard handles extraction and verification via JwtStrategy
      const canActivate = await super.canActivate(context);

      if (canActivate) {
        const user = request.user;

        // 4. SECURE BY DEFAULT: Verify audience
        if (!user || user.aud !== "authenticated") {
          this.logger.error(
            `[${request.method} ${request.url}] Forbidden: Invalid user audience: ${user?.aud}`,
          );
          throw new ForbiddenException("Invalid user audience");
        }
        return true;
      }

      return false;
    } catch (error) {
      // 5. If public, allow even if auth fails
      if (isPublic) {
        return true;
      }

      // Propagate known exceptions, otherwise wrap in Unauthorized
      if (
        error instanceof UnauthorizedException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      // const _message =
      //   error instanceof Error ? error.message : "Authentication failed";
      // this.logger.error(`Auth verification failed: ${_message}`);
      throw new UnauthorizedException("Authentication failed");
    }
  }

  handleRequest<TUser = unknown>(
    err: unknown,
    user: unknown,
    info: unknown,
    context: ExecutionContext,
    _status?: unknown,
  ): TUser {
    if (err || !user) {
      const isPublic = this.reflector.getAllAndOverride<boolean>(
        IS_PUBLIC_KEY,
        [context.getHandler(), context.getClass()],
      );

      // Only log errors if the route is NOT public
      if (!isPublic) {
        const request = context.switchToHttp().getRequest();
        const method = request.method;
        const url = request.url;

        if (info) {
          const infoObj = info as Record<string, unknown>;
          const message: string =
            info instanceof Error
              ? info.message
              : String(infoObj?.message ?? info);
          if (message === "No auth token") {
            this.logger.warn(
              `[${method} ${url}] JWT Validation Error: ${message}`,
            );
          } else {
            this.logger.error(
              `[${method} ${url}] JWT Validation Error: ${message}`,
            );
          }
        }
        if (err instanceof Error) {
          this.logger.error(`[${method} ${url}] Auth Error: ${err.message}`);
        }
      }

      if (isPublic) {
        return null as TUser; // Implicitly handled by canActivate logic
      }

      throw err || new UnauthorizedException("Authentication failed");
    }
    return user as TUser;
  }
}
