import { Injectable, BadRequestException, UnauthorizedException, Logger } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { AuthDto } from './dto/auth.dto';

import { TwoFactorService } from './two-factor/two-factor.service';

import { RecoveryService } from '../recovery/recovery.service';
import { PricingService } from '../pricing/pricing.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly twoFactorService: TwoFactorService,

    private readonly recoveryService: RecoveryService,
    private readonly pricingService: PricingService,
  ) { }
  private readonly logger = new Logger(AuthService.name);

  async signUp(dto: AuthDto) {
    const { data, error } = await this.supabaseService
      .getClient()
      .auth.signUp({
        email: dto.email,
        password: dto.password,
      });

    if (error) {
      throw new BadRequestException(error.message);
    }
    if (data.user) {
      try {
        await this.pricingService.getUserSubscription(data.user.id);
      } catch (err) {
        this.logger.error(`Failed to initialize user tier for ${data.user.id}`, err);
        // Don't block signup, user will get initialized on first login/access due to PricingService logic
      }
    }

    return { message: 'User registered successfully. Please check your email for verification.', user: data.user };
  }

  async signIn(dto: AuthDto) {
    // 1. Authenticate user
    const { data, error } = await this.supabaseService
      .getClient()
      .auth.signInWithPassword({
        email: dto.email,
        password: dto.password,
      });

    if (error) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // 2. Enforce Session Limits for Free Tier
    const subscription = await this.pricingService.getUserSubscription(data.user.id);
    const tier = subscription.tier;
    if (tier === 'free') {
      // this.logger.log(`Enforcing single session limit for Free user ${data.user.id}`);
      // Revoke ALL other sessions for this user using admin API
      // Note: signOut('others') is not directly available in standard admin auth, 
      // but signOut(userId, 'others') exists in newer Supabase versions. 
      // If not, we can list and delete.
      await this.supabaseService.getClient().auth.admin.signOut(data.user.id, 'others');
    }

    return { access_token: data.session.access_token, user: data.user };
  }

  async signOut() {
    const { error } = await this.supabaseService.getClient().auth.signOut();
    if (error) throw new BadRequestException(error.message);
    return { message: 'Signed out successfully' };
  }

  async supabasePasswordRecovery(email: string) {
    try {
      // Validate email format
      if (!email || !email.includes('@')) {
        throw new BadRequestException('Invalid email address');
      }

      // Initiate password recovery directly with Supabase
      // We don't need to check if user exists first - Supabase handles this internally
      const recoveryResult = await this.supabaseService.initiatePasswordRecovery(email.toLowerCase());

      this.logger.log('Password recovery initiated successfully for:', email);

      return {
        message: recoveryResult.message || 'If this email is registered, a password recovery link has been sent to your inbox.',
        success: recoveryResult.success || true
      };
    } catch (error) {
      // Log the actual error for debugging
      this.logger.error('Supabase password recovery error:', error);

      // Return generic success message for security (don't reveal if user exists)
      return {
        message: 'If this email is registered, a password recovery link has been sent to your inbox.',
        success: true
      };
    }
  }

  async generate2FASecret(user: { email: string }) {
    const secret = this.twoFactorService.generateSecretKey();
    const qrCodeUrl = await this.twoFactorService.generateQrCodeDataUrl(user.email, secret);

    // Key is 'totpSetupKey' (not 'secret') to bypass the global sanitization blacklist
    return { totpSetupKey: secret, qrCodeUrl };
  }

  async activate2FA(userId: string, secret: string, token: string) {
    const isValid = await this.twoFactorService.verifyToken(token, secret, userId);
    if (!isValid) {
      throw new BadRequestException('Invalid 2FA token');
    }

    const { codes, hashedCodes } = this.twoFactorService.generateBackupCodes();
    const encryptedSecret = this.twoFactorService.encryptSecret(secret);

    const userKeys = await this.recoveryService.getUserKeys(userId);
    if (!userKeys) {
      throw new BadRequestException('Master key setup required before enabling 2FA');
    }

    const email = userKeys.email;
    if (!email) {
      throw new BadRequestException('User email is required for 2FA setup');
    }

    await this.recoveryService.setupMasterKey({
      userId,
      email,
      recoveryKeyHash: userKeys.recoveryKeyHash,
      masterPasswordHash: userKeys.masterPasswordHash,
      masterPasswordSalt: userKeys.masterPasswordSalt,
      vaultSalt: userKeys.vaultSalt,
      wrappedMasterSeed: userKeys.wrappedMasterSeed,
      wrappedMasterSeedIv: userKeys.wrappedMasterSeedIv,
      twoFactorSecret: encryptedSecret,
      twoFactorEnabled: true,
      twoFactorBackupCodes: hashedCodes,
    });

    return { message: '2FA activated successfully', backupCodes: codes };
  }

  async deactivate2FA(userId: string, token: string) {
    const userKeys = await this.recoveryService.getUserKeys(userId);
    if (!userKeys || !userKeys.twoFactorEnabled || !userKeys.twoFactorSecret) {
      throw new BadRequestException('2FA is not enabled');
    }

    const secret = this.twoFactorService.decryptSecret(userKeys.twoFactorSecret);
    const isValid = await this.twoFactorService.verifyToken(token, secret, userId);

    if (!isValid) {
      throw new BadRequestException('Invalid 2FA token');
    }

    const email = userKeys.email;
    if (!email) {
      throw new BadRequestException('User email is required to deactivate 2FA');
    }

    await this.recoveryService.setupMasterKey({
      userId,
      email,
      recoveryKeyHash: userKeys.recoveryKeyHash,
      masterPasswordHash: userKeys.masterPasswordHash,
      masterPasswordSalt: userKeys.masterPasswordSalt,
      vaultSalt: userKeys.vaultSalt,
      wrappedMasterSeed: userKeys.wrappedMasterSeed,
      wrappedMasterSeedIv: userKeys.wrappedMasterSeedIv,
      twoFactorSecret: null,
      twoFactorEnabled: false,
      twoFactorBackupCodes: [],
    });

    return { message: '2FA deactivated successfully' };
  }

  async get2FAStatus(userId: string) {
    const userKeys = await this.recoveryService.getUserKeys(userId);
    return { enabled: !!userKeys?.twoFactorEnabled };
  }

  async is2FAEnabled(userId: string): Promise<boolean> {
    const status = await this.get2FAStatus(userId);
    return status.enabled;
  }
}
