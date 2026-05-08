import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { IS_PUBLIC_KEY } from "../decorator/public.decorator";
import { ApiKeyService } from "./api-key.service";

@Injectable()
export class APIGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private apiKeyService: ApiKeyService,
  ) { }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Check if the route or controller is marked as public
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const apiKey = request.headers["x-api-key"];

    if (!apiKey) {
      throw new HttpException("No API key provided", HttpStatus.UNAUTHORIZED);
    }

    try {
      const result = await this.apiKeyService.validateKey(apiKey);
      // System keys pass through without attaching user-specific info
      if (result !== "system") {
        request["apiKey"] = result;
      }
      return true;
    } catch (_error) {
      throw new HttpException("Invalid API key", HttpStatus.UNAUTHORIZED);
    }
  }
}
