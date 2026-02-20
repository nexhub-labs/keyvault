// src/projects/projects.module.ts
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ProjectsService } from './projects.service';
import { ProjectsController } from './projects.controller';
import { Project, ProjectSchema } from '../schemas/project.schema';
import { Team, TeamSchema } from '../schemas/team.schema';
import { Family, FamilySchema } from '../schemas/family.schema';
import { PricingModule } from '../pricing/pricing.module';

@Module({
    imports: [
        MongooseModule.forFeature([
            { name: Project.name, schema: ProjectSchema },
            { name: Team.name, schema: TeamSchema },
            { name: Family.name, schema: FamilySchema },
        ]),
        PricingModule,
    ],
    controllers: [ProjectsController],
    providers: [ProjectsService],
    exports: [ProjectsService],
})
export class ProjectsModule { }
