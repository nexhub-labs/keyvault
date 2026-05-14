import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsArray,
  ArrayMaxSize,
  MaxLength,
  Matches,
  IsIn,
} from "class-validator";

const TAG_REGEX = /^[a-zA-Z0-9-]+$/;
const FOLDER_REGEX = /^[a-zA-Z0-9\-/_ ]+$/;

export class StoreVaultItemDto {
  @IsString()
  @IsNotEmpty()
  keyName!: string;

  @IsString()
  @IsNotEmpty()
  encryptedData!: string;

  @IsString()
  @IsNotEmpty()
  iv!: string;

  @IsString()
  @IsOptional()
  @IsIn(["password", "env_var", "key"])
  secretType?: string;

  @IsString()
  @IsOptional()
  projectId?: string;

  @IsString()
  @IsOptional()
  teamId?: string;

  @IsString()
  @IsOptional()
  familyId?: string;

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @Matches(TAG_REGEX, { each: true, message: "Tags may only contain alphanumeric characters and hyphens" })
  tags?: string[];

  @IsString()
  @IsOptional()
  @MaxLength(100)
  @Matches(FOLDER_REGEX, { message: "Folder may only contain alphanumeric characters, hyphens, underscores, slashes, and spaces" })
  folder?: string;
}

export class UpdateVaultItemDto {
  @IsString()
  @IsNotEmpty()
  keyName!: string;

  @IsString()
  @IsOptional()
  projectId?: string;

  @IsString()
  @IsOptional()
  currentTeamId?: string;

  @IsString()
  @IsOptional()
  currentFamilyId?: string;

  @IsString()
  @IsOptional()
  encryptedData?: string;

  @IsString()
  @IsOptional()
  iv?: string;

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @Matches(TAG_REGEX, { each: true, message: "Tags may only contain alphanumeric characters and hyphens" })
  tags?: string[];

  @IsString()
  @IsOptional()
  @MaxLength(100)
  @Matches(FOLDER_REGEX, { message: "Folder may only contain alphanumeric characters, hyphens, underscores, slashes, and spaces" })
  folder?: string;
}

export class DeleteVaultItemDto {
  @IsString()
  @IsNotEmpty()
  keyName!: string;

  @IsString()
  @IsOptional()
  teamId?: string;

  @IsString()
  @IsOptional()
  familyId?: string;
}

export class ListSecretsQueryDto {
  @IsString()
  @IsOptional()
  projectId?: string;

  @IsString()
  @IsOptional()
  teamId?: string;

  @IsString()
  @IsOptional()
  familyId?: string;

  @IsString()
  @IsOptional()
  @IsIn(["password", "env_var", "key"])
  secretType?: string;
}

export class RetrieveSecretQueryDto {
  @IsString()
  @IsOptional()
  teamId?: string;

  @IsString()
  @IsOptional()
  familyId?: string;
}
