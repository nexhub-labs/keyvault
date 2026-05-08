import { Module } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import { AdminService } from "./admin.service";
import { AdminController } from "./admin.controller";
import { Admin, AdminSchema } from "../schemas/admin.schema";
import {
  SystemConfig,
  SystemConfigSchema,
} from "../schemas/system-config.schema";
import { KeyVault, KeyVaultSchema } from "../schemas/keyvault.schema";
import {
  UserSubscription,
  UserSubscriptionSchema,
} from "../schemas/user-subscription.schema";
import { Team, TeamSchema } from "../schemas/team.schema";
import { Project, ProjectSchema } from "../schemas/project.schema";
import { UserKeys, UserKeysSchema } from "../schemas/user-keys.schema";
import { AuthModule } from "../auth/auth.module";
import { AuditModule } from "../audit/audit.module";

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Admin.name, schema: AdminSchema },
      { name: SystemConfig.name, schema: SystemConfigSchema },
      { name: KeyVault.name, schema: KeyVaultSchema },
      { name: UserSubscription.name, schema: UserSubscriptionSchema },
      { name: Team.name, schema: TeamSchema },
      { name: Project.name, schema: ProjectSchema },
      { name: UserKeys.name, schema: UserKeysSchema },
    ]),
    AuthModule,
    AuditModule,
  ],
  providers: [AdminService],
  controllers: [AdminController],
  exports: [AdminService],
})
export class AdminModule {}
