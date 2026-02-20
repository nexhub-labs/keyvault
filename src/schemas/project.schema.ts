import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ProjectDocument = HydratedDocument<Project>;

@Schema({ timestamps: true })
export class Project {
    @Prop({ required: true })
    name!: string;

    @Prop({ required: true })
    ownerId!: string; // user or team id

    @Prop({ required: true, enum: ['individual', 'team', 'family'] })
    type!: string;

    @Prop()
    teamId?: string; // Optional, set if type is 'team'

    @Prop()
    familyId?: string; // Optional, set if type is 'family'
}

export const ProjectSchema = SchemaFactory.createForClass(Project);
