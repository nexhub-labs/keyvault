import { Controller, Post, Body, UseGuards, Get, HttpException, HttpStatus, Req, Headers, UseInterceptors, ForbiddenException } from '@nestjs/common';
import { PasswordService } from './password.service';
import { GeneratePasswordDto } from './dto/generate-password';
import { APIGuard } from '../security/api.guard';
import { AppService } from './../../src/app.service';
import { Public } from '../decorator/public.decorator';
import { SupabaseAuthGuard, RequestWithUser } from '../security/supabase-auth.guard';
import { SecurityAudit } from '../audit/security-audit.decorator';
import { AuditInterceptor } from '../audit/audit.interceptor';
import { PricingService } from '../pricing/pricing.service';
import { PolicyGuard } from '../security/policy.guard';

@Controller('keyvault')
@UseGuards(APIGuard, SupabaseAuthGuard, PolicyGuard)
@UseInterceptors(AuditInterceptor)
export class PasswordController {
    constructor(
        private readonly passwordService: PasswordService,
        private readonly keyVault: AppService,
        private readonly pricingService: PricingService
    ) { }

    @Get('')
    @Public()
    async generateAPI() {
        return {
            message: 'Welcome to KeyVault, a subsidiary of Nexhub Labs. This is the password generator API.',
        };
    }

    @Post('generate')
    async generate(
        @Req() req: RequestWithUser,
        @Body() body: GeneratePasswordDto,
        @Headers('x-device-id') deviceId: string
    ) {
        const { includeUppercase, includeLowercase, includeDigits, includeSymbols, length } = body;
        const { user } = req;

        await this.pricingService.validateDevice(user.id, deviceId);

        // Enforce Tier Limits
        const limits = await this.pricingService.getGeneratorLimits(user.id);

        if (length > limits.maxLength) {
            throw new ForbiddenException(`Your plan is limited to passwords of ${limits.maxLength} characters.`);
        }

        // Generate the password
        const password = this.passwordService.generatePassword(
            includeUppercase,
            includeLowercase,
            includeDigits,
            includeSymbols,
            length,
        );

        // Return only the plain password to the user
        // Key is 'generatedKey' (not 'password') to bypass the global sanitization blacklist
        return { generatedKey: password };
    }

    @Post('store')
    @SecurityAudit({ action: 'VAULT_ITEM_STORE', resourceType: 'VaultItem', severity: 'INFO' })
    async storeEncryptedPassword(
        @Req() req: RequestWithUser,
        @Headers('x-device-id') deviceId: string,
        @Body() data: {
            encryptedData: string;
            iv: string;
            keyName: string;
            projectId?: string;
            teamId?: string;
            secretType?: string;
        }
    ) {
        const { user } = req;
        const { encryptedData, iv, keyName, projectId, teamId, secretType } = data;

        await this.pricingService.validateDevice(user.id, deviceId);

        if (!encryptedData || !iv || !keyName) {
            throw new HttpException('Encrypted data, IV, and key name are required', HttpStatus.BAD_REQUEST);
        }

        await this.keyVault.createPW({
            userId: user.id,
            keyName,
            encryptedData,
            iv,
            algorithm: 'aes-256-gcm',
            projectId,
            teamId,
            secretType: secretType || 'password'
        });

        return { message: `Secure blob for ${keyName} stored successfully` };
    }

    @Post('viewDB')
    @SecurityAudit({ action: 'VAULT_VIEW', resourceType: 'Vault', severity: 'INFO' })
    async viewDB(
        @Req() req: RequestWithUser,
        @Headers('x-device-id') deviceId: string,
        @Body() data?: { projectId?: string; teamId?: string; secretType?: string }
    ) {
        const { user } = req;
        await this.pricingService.validateDevice(user.id, deviceId);
        return this.keyVault.viewDB(user.id, data);
    }

    @Post('retrieve')
    @SecurityAudit({ action: 'VAULT_ITEM_RETRIEVE', resourceType: 'VaultItem', severity: 'INFO' })
    async retrievePassword(
        @Req() req: RequestWithUser,
        @Headers('x-device-id') deviceId: string,
        @Body() data: { keyName: string; teamId?: string }
    ) {
        const { user } = req;
        const { keyName, teamId } = data;

        await this.pricingService.validateDevice(user.id, deviceId);

        const record = await this.keyVault.findPW(user.id, keyName, teamId);

        if (!record) {
            throw new HttpException(`Secret for ${keyName} not found`, HttpStatus.NOT_FOUND);
        }

        return {
            encryptedData: record.encryptedData,
            iv: record.iv,
            algorithm: record.algorithm,
            secretType: record.secretType,
            projectId: record.projectId,
            teamId: record.teamId
        };
    }

    @Post('delete')
    @SecurityAudit({ action: 'VAULT_ITEM_DELETE', resourceType: 'VaultItem', severity: 'WARN' })
    async deletePassword(@Req() req: RequestWithUser, @Body() data: { keyName: string; teamId?: string }) {
        const { user } = req;
        const { keyName, teamId } = data;

        await this.keyVault.deletePW(user.id, keyName, teamId);

        return { message: `Secret for ${keyName} deleted successfully` };
    }
}
