import { IsBoolean, IsInt, Min, Max } from "class-validator";
import {
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
} from "../../constants/password";

export class GeneratePasswordDto {
  @IsBoolean()
  includeUppercase!: boolean;

  @IsBoolean()
  includeLowercase!: boolean;

  @IsBoolean()
  includeDigits!: boolean;

  @IsBoolean()
  includeSymbols!: boolean;

  @IsInt()
  @Min(MIN_PASSWORD_LENGTH)
  @Max(MAX_PASSWORD_LENGTH)
  length!: number;
}
