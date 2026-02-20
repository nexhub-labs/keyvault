import { Module, Global, forwardRef } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SanitizationService } from './sanitization/sanitization.service';
import { SanitizationInterceptor } from './sanitization/sanitization.interceptor';
import { TenancyIsolationGuard } from './tenancy-isolation.guard';
import { APIGuard } from './api.guard';
import { SupabaseAuthGuard } from './supabase-auth.guard';
import { PolicyGuard } from './policy.guard';
import { TeamsModule } from '../teams/teams.module';
import { FamilyModule } from '../family/family.module';
import { ProjectsModule } from '../projects/projects.module';
import { AuthModule } from '../auth/auth.module';
import { Team, TeamSchema } from '../schemas/team.schema';

@Global()
@Module({
    imports: [
        MongooseModule.forFeature([{ name: Team.name, schema: TeamSchema }]),
        forwardRef(() => TeamsModule),
        FamilyModule,
        ProjectsModule,
        forwardRef(() => AuthModule),
    ],
    providers: [
        SanitizationService,
        SanitizationInterceptor,
        TenancyIsolationGuard,
        PolicyGuard,
        APIGuard,
        SupabaseAuthGuard,
    ],
    exports: [
        SanitizationService,
        SanitizationInterceptor,
        TenancyIsolationGuard,
        PolicyGuard,
        APIGuard,
        SupabaseAuthGuard,
    ],
})
export class SecurityModule { }
