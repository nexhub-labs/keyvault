import { Module } from "@nestjs/common";
import { AppController } from "./app.controller";
import { AppService } from "./app.service";
import { PasswordService } from "./password/password.service";
import { PasswordController } from "./password/password.controller";
import { ConfigService, ConfigModule } from "@nestjs/config";
import { MongooseModule } from "@nestjs/mongoose";
import { KeyVault, KeyVaultSchema } from "./schemas/keyvault.schema";
import { Otp, OtpSchema } from "./schemas/otp.schema";
import { Project, ProjectSchema } from "./schemas/project.schema";
import { TeamsModule } from "./teams/teams.module";
import { ProjectsModule } from "./projects/projects.module";
import { FamilyModule } from "./family/family.module";
import { AuthModule } from "./auth/auth.module";
import { RecoveryModule } from "./recovery/recovery.module";
import { EmailModule } from "./email/email.module";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { APP_GUARD } from "@nestjs/core";
import { validate } from "./env.validation";
import { PricingModule } from "./pricing/pricing.module";
import { SupabaseModule } from "./supabase/supabase.module";
import { ConfigWatcherService } from "./config-watcher.service";
import { CacheModule } from "@nestjs/cache-manager";
import Keyv from "keyv";
import KeyvRedis from "@keyv/redis";
import { Team, TeamSchema } from "./schemas/team.schema";
import { TeamKey, TeamKeySchema } from "./schemas/team-keys.schema";
import { Family, FamilySchema } from "./schemas/family.schema";
import { PasskeyModule } from "./auth/passkey/passkey.module";
import { AuditModule } from "./audit/audit.module";
import { SecurityModule } from "./security/security.module";
import { SecurityHealthModule } from "./security-health/security-health.module";
import { EmergencyAccessModule } from "./emergency-access/emergency-access.module";
import { AdminModule } from "./admin/admin.module";

@Module({
  imports: [
    SecurityModule,
    SecurityHealthModule,
    EmergencyAccessModule,
    AdminModule,
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [".env.local", ".env"],
      validate,
    }),
    AuditModule,
    MongooseModule.forRootAsync({
      useFactory: async (configService: ConfigService) => ({
        uri: configService.get<string>("KEYVAULT_DATABASE_URL"),
      }),
      inject: [ConfigService],
    }),

    MongooseModule.forFeature([
      { name: KeyVault.name, schema: KeyVaultSchema },
      { name: Otp.name, schema: OtpSchema },
      { name: Team.name, schema: TeamSchema },
      { name: TeamKey.name, schema: TeamKeySchema },
      { name: Project.name, schema: ProjectSchema },
      { name: Family.name, schema: FamilySchema },
    ]),

    ThrottlerModule.forRoot([
      {
        ttl: 60000,
        limit: 100,
      },
    ]),
    PricingModule,
    SupabaseModule,
    TeamsModule,
    FamilyModule,
    ProjectsModule,
    AuthModule,
    RecoveryModule,
    EmailModule,
    CacheModule.registerAsync({
      isGlobal: true,
      useFactory: (configService: ConfigService) => {
        const redisHost = configService.get<string>("REDIS_HOST");
        const redisPort = configService.get<number>("REDIS_PORT");
        const stores: Keyv[] = (redisHost && redisPort)
          ? [new Keyv({ store: new KeyvRedis(`redis://${redisHost}:${redisPort}`), ttl: 90_000 })]
          : [new Keyv({ ttl: 90_000 })];
        return { stores };
      },
      inject: [ConfigService],
    }),
    PasskeyModule,
  ],
  controllers: [AppController, PasswordController],
  providers: [
    AppService,
    PasswordService,
    ConfigWatcherService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
