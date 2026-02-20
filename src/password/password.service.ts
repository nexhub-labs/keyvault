import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from 'src/constants/password';

@Injectable()
export class PasswordService {
  generatePassword(
    includeUppercase: boolean,
    includeLowercase: boolean,
    includeDigits: boolean,
    includeSymbols: boolean,
    length: number,
  ): string {
    if (length < MIN_PASSWORD_LENGTH || length > MAX_PASSWORD_LENGTH) {
      throw new HttpException(`Password length must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters`, HttpStatus.BAD_REQUEST);
    }
    let charset = '';
    const charsets = {
      uppercase: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
      lowercase: 'abcdefghijklmnopqrstuvwxyz',
      digits: '0123456789',
      symbols: '!@#$%^&*()_+[]{}|;:,.<>?',
    };

    if (includeUppercase) charset += charsets.uppercase;
    if (includeLowercase) charset += charsets.lowercase;
    if (includeDigits) charset += charsets.digits;
    if (includeSymbols) charset += charsets.symbols;

    if (!charset) throw new HttpException(`At least one character set must be selected.`, HttpStatus.EXPECTATION_FAILED);

    const getRandomChar = (characters: string) =>
      characters.charAt(crypto.randomInt(0, characters.length));

    return Array.from({ length })
      .map(() => getRandomChar(charset))
      .join('');
  }
}
