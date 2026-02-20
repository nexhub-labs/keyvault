import { Body, Controller, Post, HttpCode, HttpStatus, UseGuards, Req, Get, ForbiddenException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthDto, SupabaseRecoveryDto } from './dto/auth.dto';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { Public } from '../decorator/public.decorator';
import { SupabaseAuthGuard, RequestWithUser } from '../security/supabase-auth.guard';
import { Throttle } from '@nestjs/throttler';
import { PricingService } from '../pricing/pricing.service';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
    constructor(
        private readonly authService: AuthService,
        private readonly pricingService: PricingService
    ) { }

    @Public() // <--- Critical: Allow access without token
    @Post('signup')
    @ApiOperation({ summary: 'Register a new user' })
    @ApiResponse({ status: 201, description: 'User successfully registered.' })
    async signUp(@Body() dto: AuthDto) {
        return this.authService.signUp(dto);
    }

    @Public() // <--- Critical
    @HttpCode(HttpStatus.OK)
    @Post('login')
    @ApiOperation({ summary: 'Login user' })
    @ApiResponse({ status: 200, description: 'Return access token.' })
    async signIn(@Body() dto: AuthDto) {
        return this.authService.signIn(dto);
    }

    @Post('logout')
    @UseGuards(SupabaseAuthGuard) // <--- Requires login to logout
    @ApiOperation({ summary: 'Logout user' })
    async signOut(@Req() _req: RequestWithUser) {
        // Note: Supabase signOut usually requires the session/token context
        // Depending on library version, might need to pass token explicitly or rely on client state
        // For backend, simply discarding the token on client side is often enough, 
        // but calling API ensures server-side session invalidation if active.
        //  const token = req.headers.authorization?.split(' ')[1];
        return this.authService.signOut();
    }

    @Public()
    @Post('supabase-recover-password')
    @Throttle({ default: { limit: 3, ttl: 900000 } }) // 3 requests per 15 minutes
    @ApiOperation({ summary: 'Initiate Supabase password recovery' })
    @ApiResponse({ status: 200, description: 'Password recovery email sent successfully.' })
    @ApiResponse({ status: 400, description: 'Invalid email or user not found.' })
    @ApiResponse({ status: 429, description: 'Too many requests. Please try again later.' })
    async supabasePasswordRecovery(@Body() dto: SupabaseRecoveryDto) {
        return this.authService.supabasePasswordRecovery(dto.email);
    }

    // ─────────────────────────────────────────────────────────────
    // TWO-FACTOR AUTHENTICATION (TOTP)
    // ─────────────────────────────────────────────────────────────

    @Get('2fa/status')
    @UseGuards(SupabaseAuthGuard)
    @ApiOperation({ summary: 'Get 2FA status for the user' })
    async get2FAStatus(@Req() req: RequestWithUser) {
        return this.authService.get2FAStatus(req.user.id);
    }

    @Get('2fa/setup')
    @UseGuards(SupabaseAuthGuard)
    @Throttle({ default: { limit: 5, ttl: 60000 } }) // Limit setup attempts
    @ApiOperation({ summary: 'Start 2FA setup' })
    async setup2FA(@Req() req: RequestWithUser) {
        const canAccess = await this.pricingService.canAccess2FA(req.user.id);
        if (!canAccess) {
            throw new ForbiddenException('Two-factor authentication is available on Individual plans and above.');
        }
        return this.authService.generate2FASecret(req.user);
    }

    @Post('2fa/activate')
    @UseGuards(SupabaseAuthGuard)
    @HttpCode(HttpStatus.OK)
    @Throttle({ default: { limit: 5, ttl: 60000 } }) // Prevent brute-force activation
    @ApiOperation({ summary: 'Activate 2FA' })
    async activate2FA(@Req() req: RequestWithUser, @Body() body: { secret: string; token: string }) {
        return this.authService.activate2FA(req.user.id, body.secret, body.token);
    }

    @Post('2fa/deactivate')
    @UseGuards(SupabaseAuthGuard)
    @HttpCode(HttpStatus.OK)
    @Throttle({ default: { limit: 3, ttl: 60000 } }) // Extremely strict deactivation limit
    @ApiOperation({ summary: 'Deactivate 2FA' })
    async deactivate2FA(@Req() req: RequestWithUser, @Body() body: { token: string }) {
        return this.authService.deactivate2FA(req.user.id, body.token);
    }
}
