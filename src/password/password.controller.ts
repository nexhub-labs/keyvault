import {
  Controller,
  Post,
  Body,
  UseGuards,
  Get,
  HttpException,
  HttpStatus,
  Req,
  Headers,
  UseInterceptors,
  ForbiddenException,
  Param,
  Query,
  NotFoundException,
} from "@nestjs/common";
import { PasswordService } from "./password.service";
import { GeneratePasswordDto } from "./dto/generate-password";
import { AppService } from "./../../src/app.service";
import { Public } from "../decorator/public.decorator";
import {
  SupabaseAuthGuard,
  RequestWithUser,
} from "../security/supabase-auth.guard";
import { SecurityAudit } from "../audit/security-audit.decorator";
import { AuditInterceptor } from "../audit/audit.interceptor";
import { PricingService } from "../pricing/pricing.service";
import { PolicyGuard } from "../security/policy.guard";
import { TenancyIsolation } from "../security/tenancy-isolation.decorator";
import { TenancyIsolationGuard } from "../security/tenancy-isolation.guard";
import { TwoFactorGuard } from "../security/two-factor.guard";
import { Throttle } from "@nestjs/throttler";

@Controller("keyvault")
@UseGuards(
  SupabaseAuthGuard,
  PolicyGuard,
  TenancyIsolationGuard,
  TwoFactorGuard,
)
@UseInterceptors(AuditInterceptor)
export class PasswordController {
  constructor(
    private readonly passwordService: PasswordService,
    private readonly keyVault: AppService,
    private readonly pricingService: PricingService,
  ) {}

  @Get("")
  @Public()
  async generateAPI() {
    return {
      message:
        "Welcome to KeyVault, a subsidiary of Nexhub Labs. This is the password generator API.",
    };
  }

  @Post("authorize-generation")
  async authorizeGeneration(
    @Req() req: RequestWithUser,
    @Body() body: GeneratePasswordDto,
    @Headers("x-device-id") deviceId: string,
  ) {
    const { length, includeSymbols } = body;
    const { user } = req;

    await this.pricingService.validateDevice(user.id, deviceId);

    // Enforce Tier Limits
    const limits = await this.pricingService.getGeneratorLimits(user.id);

    if (length > limits.maxLength) {
      throw new ForbiddenException(
        `Your plan is limited to passwords of ${limits.maxLength} characters.`,
      );
    }

    if (includeSymbols && !limits.allowSymbols) {
      throw new ForbiddenException(
        "Advanced symbols are only available in Individual, Family, and Team plans.",
      );
    }

    // Return authorization to the client
    // This confirms the server approves of these parameters
    return {
      authorized: true,
      maxLength: limits.maxLength,
      message: "Parameters authorized for client-side generation",
    };
  }

  @Post("store")
  @TenancyIsolation({ resourceType: "VaultItem", idParam: "keyName" }) // Validates teamId/familyId/projectId if present
  @SecurityAudit({
    action: "VAULT_ITEM_STORE",
    resourceType: "VaultItem",
    severity: "INFO",
  })
  async storeEncryptedPassword(
    @Req() req: RequestWithUser,
    @Headers("x-device-id") deviceId: string,
    @Body()
    data: {
      encryptedData: string;
      iv: string;
      keyName: string;
      projectId?: string;
      teamId?: string;
      familyId?: string;
      tags?: string[];
      secretType?: string;
      folder?: string;
    },
  ) {
    const { user } = req;
    const {
      encryptedData,
      iv,
      keyName,
      projectId,
      teamId,
      familyId,
      tags,
      secretType,
      folder,
    } = data;

    await this.pricingService.validateDevice(user.id, deviceId);

    if (!encryptedData || !iv || !keyName) {
      throw new HttpException(
        "Encrypted data, IV, and key name are required",
        HttpStatus.BAD_REQUEST,
      );
    }

    await this.keyVault.createPW({
      userId: user.id,
      keyName,
      encryptedData,
      iv,
      algorithm: "aes-256-gcm",
      projectId,
      teamId,
      familyId,
      tags: tags || [],
      secretType: secretType || "password",
      folder: folder || "Unassigned",
    });

    return { message: `Secure blob for ${keyName} stored successfully` };
  }

  @Post("update")
  @TenancyIsolation({ resourceType: "VaultItem", idParam: "keyName" })
  @SecurityAudit({
    action: "VAULT_ITEM_UPDATE",
    resourceType: "VaultItem",
    severity: "INFO",
  })
  async updateEncryptedPassword(
    @Req() req: RequestWithUser,
    @Headers("x-device-id") deviceId: string,
    @Body()
    data: {
      keyName: string;
      projectId?: string;
      tags?: string[];
      folder?: string;
      encryptedData?: string;
      iv?: string;
      currentTeamId?: string;
      currentFamilyId?: string;
    },
  ) {
    const { user } = req;
    const {
      keyName,
      projectId,
      tags,
      folder,
      encryptedData,
      iv,
      currentTeamId,
      currentFamilyId,
    } = data;

    await this.pricingService.validateDevice(user.id, deviceId);

    if (!keyName) {
      throw new HttpException(
        "Key name is required for update",
        HttpStatus.BAD_REQUEST,
      );
    }

    await this.keyVault.updatePW(
      user.id,
      keyName,
      { projectId, tags, folder, encryptedData, iv },
      currentTeamId,
      currentFamilyId,
    );

    return { message: `Metadata for ${keyName} updated successfully` };
  }

  @Get("secrets")
  @Throttle({ default: { limit: 10, ttl: 60000 } }) // Limit retrieval rate to 10/min
  @TenancyIsolation({ resourceType: "VaultItem", idParam: "keyName" })
  @SecurityAudit({
    action: "VAULT_VIEW",
    resourceType: "Vault",
    severity: "INFO",
  })
  async listSecrets(
    @Req() req: RequestWithUser,
    @Headers("x-device-id") deviceId: string,
    @Query()
    query?: {
      projectId?: string;
      teamId?: string;
      familyId?: string;
      secretType?: string;
    },
  ) {
    const { user } = req;
    await this.pricingService.validateDevice(user.id, deviceId);
    return this.keyVault.viewDB(user.id, query);
  }

  @Get("secrets/:keyName")
  @Throttle({ default: { limit: 10, ttl: 60000 } }) // Limit retrieval rate to 10/min (Defense against bulk export attempts)
  @TenancyIsolation({ resourceType: "VaultItem", idParam: "keyName" })
  @SecurityAudit({
    action: "VAULT_ITEM_RETRIEVE",
    resourceType: "VaultItem",
    severity: "INFO",
  })
  async retrieveSecret(
    @Req() req: RequestWithUser,
    @Headers("x-device-id") deviceId: string,
    @Param("keyName") keyName: string,
    @Query() query?: { teamId?: string; familyId?: string },
  ) {
    const { user } = req;

    await this.pricingService.validateDevice(user.id, deviceId);

    const record = await this.keyVault.findPW(
      user.id,
      keyName,
      query?.teamId,
      query?.familyId,
    );

    if (!record) {
      throw new HttpException(
        `Secret for ${keyName} not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    return {
      encryptedData: record.encryptedData,
      iv: record.iv,
      algorithm: record.algorithm,
      secretType: record.secretType,
      projectId: record.projectId,
      teamId: record.teamId,
      familyId: record.familyId,
      tags: record.tags,
      folder: record.folder,
    };
  }

  @Post("delete")
  @TenancyIsolation({ resourceType: "VaultItem", idParam: "keyName" })
  @SecurityAudit({
    action: "VAULT_ITEM_DELETE",
    resourceType: "VaultItem",
    severity: "WARN",
  })
  async deletePassword(
    @Req() req: RequestWithUser,
    @Body() data: { keyName: string; teamId?: string; familyId?: string },
  ) {
    const { user } = req;
    const { keyName, teamId, familyId } = data;

    await this.keyVault.deletePW(user.id, keyName, teamId, familyId);

    return { message: `Secret for ${keyName} deleted successfully` };
  }
}
