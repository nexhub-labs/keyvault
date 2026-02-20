// src/teams/teams.module.ts
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TeamsService } from './teams.service';
import { TeamsController } from './teams.controller';
import { Team, TeamSchema } from '../schemas/team.schema';
import { TeamKey, TeamKeySchema } from '../schemas/team-keys.schema';
import { UserKeys, UserKeysSchema } from '../schemas/user-keys.schema';
import { Otp, OtpSchema } from '../schemas/otp.schema';
import { SupabaseModule } from '../supabase/supabase.module';
import { EmailService } from '../email/email.service';
import { PricingModule } from '../pricing/pricing.module';
import { RecoveryModule } from '../recovery/recovery.module';

@Module({
    imports: [
        MongooseModule.forFeature([
            { name: Team.name, schema: TeamSchema },
            { name: TeamKey.name, schema: TeamKeySchema },
            { name: TeamKey.name, schema: TeamKeySchema },
            { name: UserKeys.name, schema: UserKeysSchema },
            { name: Otp.name, schema: OtpSchema },
            { name: Otp.name, schema: OtpSchema },
        ]),
        SupabaseModule,
        PricingModule,
        RecoveryModule,
    ],
    controllers: [TeamsController],
    providers: [TeamsService, EmailService],
    exports: [TeamsService],
})
export class TeamsModule { }
