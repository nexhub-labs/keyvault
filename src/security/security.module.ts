import { Module, Global, forwardRef } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import { SanitizationService } from "./sanitization/sanitization.service";
import { SanitizationInterceptor } from "./sanitization/sanitization.interceptor";
import { TenancyIsolationGuard } from "./tenancy-isolation.guard";
import { APIGuard } from "./api.guard";
import { SupabaseAuthGuard } from "./supabase-auth.guard";
import { PolicyGuard } from "./policy.guard";
import { TeamsModule } from "../teams/teams.module";
import { FamilyModule } from "../family/family.module";
import { ProjectsModule } from "../projects/projects.module";
import { AuthModule } from "../auth/auth.module";
import { RecoveryModule } from "../recovery/recovery.module";
import { Team, TeamSchema } from "../schemas/team.schema";
import { ApiKey, ApiKeySchema } from "../schemas/api-key.schema";
import { ApiKeyService } from "./api-key.service";
import { CryptoService } from "./crypto.service";
import { TimingSafeAuthService } from "./timing-safe-auth.service";
import { ApiKeyController } from "./api-key.controller";
import { TwoFactorGuard } from "./two-factor.guard";

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Team.name, schema: TeamSchema },
      { name: ApiKey.name, schema: ApiKeySchema },
    ]),
    forwardRef(() => TeamsModule),
    FamilyModule,
    ProjectsModule,
    forwardRef(() => AuthModule),
    forwardRef(() => RecoveryModule),
  ],
  controllers: [ApiKeyController],
  providers: [
    ApiKeyService,
    SanitizationService,
    SanitizationInterceptor,
    TenancyIsolationGuard,
    TwoFactorGuard,
    PolicyGuard,
    APIGuard,
    SupabaseAuthGuard,
    CryptoService,
    TimingSafeAuthService,
  ],
  exports: [
    ApiKeyService,
    SanitizationService,
    SanitizationInterceptor,
    TenancyIsolationGuard,
    TwoFactorGuard,
    PolicyGuard,
    APIGuard,
    SupabaseAuthGuard,
    CryptoService,
    TimingSafeAuthService,
  ],
})
export class SecurityModule {}
