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
import {
  StoreVaultItemDto,
  UpdateVaultItemDto,
  DeleteVaultItemDto,
  ListSecretsQueryDto,
  RetrieveSecretQueryDto,
} from "./dto/vault.dto";
import { AppService } from "./../../src/app.service";
import { Public } from "../decorator/public.decorator";
import { SkipTwoFactor } from "../decorator/skip-two-factor.decorator";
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
  @SkipTwoFactor()
  @TenancyIsolation({ resourceType: "VaultItem", idParam: "keyName" })
  @SecurityAudit({
    action: "VAULT_ITEM_STORE",
    resourceType: "VaultItem",
    severity: "INFO",
  })
  async storeEncryptedPassword(
    @Req() req: RequestWithUser,
    @Headers("x-device-id") deviceId: string,
    @Body() data: StoreVaultItemDto,
  ) {
    const { user } = req;
    await this.pricingService.validateDevice(user.id, deviceId);
    await this.keyVault.createPW({
      userId: user.id,
      keyName: data.keyName,
      encryptedData: data.encryptedData,
      iv: data.iv,
      algorithm: "aes-256-gcm",
      projectId: data.projectId,
      teamId: data.teamId,
      familyId: data.familyId,
      tags: data.tags ?? [],
      secretType: data.secretType ?? "password",
      folder: data.folder ?? "Unassigned",
    });
    return { message: `Secure blob for ${data.keyName} stored successfully` };
  }

  @Post("update")
  @SkipTwoFactor()
  @TenancyIsolation({ resourceType: "VaultItem", idParam: "keyName" })
  @SecurityAudit({
    action: "VAULT_ITEM_UPDATE",
    resourceType: "VaultItem",
    severity: "INFO",
  })
  async updateEncryptedPassword(
    @Req() req: RequestWithUser,
    @Headers("x-device-id") deviceId: string,
    @Body() data: UpdateVaultItemDto,
  ) {
    const { user } = req;
    await this.pricingService.validateDevice(user.id, deviceId);
    await this.keyVault.updatePW(
      user.id,
      data.keyName,
      {
        projectId: data.projectId,
        tags: data.tags,
        folder: data.folder,
        encryptedData: data.encryptedData,
        iv: data.iv,
      },
      data.currentTeamId,
      data.currentFamilyId,
    );
    return { message: `Metadata for ${data.keyName} updated successfully` };
  }

  @Get("secrets")
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @TenancyIsolation({ resourceType: "VaultItem", idParam: "keyName" })
  @SecurityAudit({
    action: "VAULT_VIEW",
    resourceType: "Vault",
    severity: "INFO",
  })
  async listSecrets(
    @Req() req: RequestWithUser,
    @Headers("x-device-id") deviceId: string,
    @Query() query: ListSecretsQueryDto,
  ) {
    const { user } = req;
    await this.pricingService.validateDevice(user.id, deviceId);
    return this.keyVault.viewDB(user.id, query);
  }

  @Get("secrets/:keyName")
  @Throttle({ default: { limit: 10, ttl: 60000 } })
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
    @Query() query: RetrieveSecretQueryDto,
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
    @Body() data: DeleteVaultItemDto,
  ) {
    const { user } = req;
    await this.keyVault.deletePW(user.id, data.keyName, data.teamId, data.familyId);
    return { message: `Secret for ${data.keyName} deleted successfully` };
  }
}
