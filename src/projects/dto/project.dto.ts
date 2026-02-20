// src/projects/dto/project.dto.ts
import { IsString, IsNotEmpty, IsEnum, IsOptional } from 'class-validator';

export class CreateProjectDto {
    @IsString()
    @IsNotEmpty()
    name!: string;

    @IsString()
    @IsOptional()
    description?: string;

    @IsEnum(['individual', 'team'])
    @IsNotEmpty()
    type!: 'individual' | 'team';

    @IsString()
    @IsOptional()
    teamId?: string;
}
