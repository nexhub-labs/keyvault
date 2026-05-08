import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  HttpException,
  Query,
} from "@nestjs/common";
import { AppService } from "./app.service";
import { Public } from "./decorator/public.decorator";

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Public()
  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Public()
  @Get("health")
  async healthCheck(@Query("public") isPublic?: string) {
    const health = await this.appService.getDetailedHealth();
    const isPublicRequest = isPublic === "true";

    // If critical services are down, return 503
    if (health.status === "down") {
      throw new HttpException(
        isPublicRequest
          ? { status: health.status, services: health.services }
          : health,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    if (isPublicRequest) {
      return {
        status: health.status,
        version: health.version,
        timestamp: health.timestamp,
        services: health.services,
      };
    }

    return health;
  }
}
