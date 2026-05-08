import { HttpException, HttpStatus, Injectable } from "@nestjs/common";
import * as crypto from "crypto";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "src/constants/password";
import { AuditService } from "../audit/audit.service";

@Injectable()
export class PasswordService {
  constructor(private readonly auditService: AuditService) {}

  /**
   * @deprecated Port password generation to client-side.
   * This method remains for legacy support but triggers a security audit warning.
   */
  async generatePassword(
    includeUppercase: boolean,
    includeLowercase: boolean,
    includeDigits: boolean,
    includeSymbols: boolean,
    length: number,
    userId?: string,
  ): Promise<string> {
    // 1. Log security warning for legacy generator usage
    await this.auditService.log({
      action: "LEGACY_PASSWORD_GENERATOR_USED",
      userId: userId || "anonymous",
      resourceType: "Security",
      severity: "WARN",
      metadata: {
        length,
        message:
          "Client is using deprecated server-side password generation. Service upgrade recommended.",
      },
    });

    if (length < MIN_PASSWORD_LENGTH || length > MAX_PASSWORD_LENGTH) {
      throw new HttpException(
        `Password length must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters`,
        HttpStatus.BAD_REQUEST,
      );
    }
    let charset = "";
    const charsets = {
      uppercase: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
      lowercase: "abcdefghijklmnopqrstuvwxyz",
      digits: "0123456789",
      symbols: "!@#$%^&*()_+[]{}|;:,.<>?",
    };

    if (includeUppercase) charset += charsets.uppercase;
    if (includeLowercase) charset += charsets.lowercase;
    if (includeDigits) charset += charsets.digits;
    if (includeSymbols) charset += charsets.symbols;

    if (!charset)
      throw new HttpException(
        `At least one character set must be selected.`,
        HttpStatus.EXPECTATION_FAILED,
      );

    const getRandomChar = (characters: string) =>
      characters.charAt(crypto.randomInt(0, characters.length));

    return Array.from({ length })
      .map(() => getRandomChar(charset))
      .join("");
  }
}
