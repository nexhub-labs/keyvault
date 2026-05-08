import { IsEmail, IsString, MinLength } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

export class AuthDto {
  @ApiProperty({ example: "user@example.com" })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: "strongPassword123" })
  @IsString()
  @MinLength(6, { message: "Password must be at least 6 characters" })
  password!: string;
}

export class AdminStepUpDto {
  @ApiProperty({ example: "123456", description: "Current TOTP code" })
  @IsString()
  totpToken!: string;
}

export class SupabaseRecoveryDto {
  @ApiProperty({
    example: "user@example.com",
    description: "Email address for Supabase password recovery",
  })
  @IsEmail({}, { message: "Please provide a valid email address" })
  email!: string;
}
