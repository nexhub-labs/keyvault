// src/teams/dto/create-team.dto.ts
import { IsString, IsNotEmpty } from 'class-validator';

export class CreateTeamDto {
    @IsString()
    @IsNotEmpty()
    name!: string;
}

// src/teams/dto/invite-member.dto.ts
export class InviteMemberDto {
    @IsString()
    @IsNotEmpty()
    email!: string;

    @IsString()
    role!: 'admin' | 'member';
}
