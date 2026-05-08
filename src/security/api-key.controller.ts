import {
  Controller,
  Post,
  Get,
  Delete,
  Body,
  Param,
  UseGuards,
  Req,
} from "@nestjs/common";
import { ApiKeyService } from "../security/api-key.service";
import {
  SupabaseAuthGuard,
  RequestWithUser,
} from "../security/supabase-auth.guard";
import { ApiTags, ApiOperation, ApiResponse } from "@nestjs/swagger";
import { SecurityAudit } from "../audit/security-audit.decorator";

@ApiTags("api-keys")
@Controller("api-keys")
@UseGuards(SupabaseAuthGuard)
export class ApiKeyController {
  constructor(private readonly apiKeyService: ApiKeyService) {}

  @Post()
  @SecurityAudit({
    action: "API_KEY_CREATE",
    resourceType: "ApiKey",
    severity: "WARN",
  })
  @ApiOperation({ summary: "Generate a new dynamic API key" })
  @ApiResponse({
    status: 201,
    description: "The API key is created and returned once.",
  })
  async createKey(
    @Req() req: RequestWithUser,
    @Body() body: { name: string; teamId?: string; projectId?: string },
  ) {
    return this.apiKeyService.generateKey(
      req.user.id,
      body.name,
      body.teamId,
      body.projectId,
    );
  }

  @Get()
  @ApiOperation({ summary: "List all your API keys" })
  async listKeys(@Req() req: RequestWithUser) {
    return this.apiKeyService.listKeys(req.user.id);
  }

  @Delete(":hash")
  @SecurityAudit({
    action: "API_KEY_REVOKE",
    resourceType: "ApiKey",
    severity: "WARN",
  })
  @ApiOperation({ summary: "Revoke an API key" })
  async revokeKey(@Req() req: RequestWithUser, @Param("hash") hash: string) {
    await this.apiKeyService.revokeKey(hash, req.user.id);
    return { message: "API key revoked successfully" };
  }
}
