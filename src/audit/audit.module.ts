import { Module, Global } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import { AuditLog, AuditLogSchema } from "../schemas/audit-log.schema";
import { AuditService } from "./audit.service";
import { PricingModule } from "../pricing/pricing.module";
import { TeamsModule } from "../teams/teams.module";
import { AuditController } from "./audit.controller";
import { SecurityModule } from "../security/security.module";

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AuditLog.name, schema: AuditLogSchema },
    ]),
    PricingModule,
    TeamsModule,
    SecurityModule,
  ],
  controllers: [AuditController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
