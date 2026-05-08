import {
  Body,
  Controller,
  Post,
  HttpCode,
  HttpStatus,
  UseGuards,
  Req,
  Get,
  ForbiddenException,
} from "@nestjs/common";
import { AuthService } from "./auth.service";
import { AdminStepUpDto, AuthDto, SupabaseRecoveryDto } from "./dto/auth.dto";
import { ApiTags, ApiOperation, ApiResponse } from "@nestjs/swagger";
import { Public } from "../decorator/public.decorator";
import {
  SupabaseAuthGuard,
  RequestWithUser,
} from "../security/supabase-auth.guard";
import { Throttle } from "@nestjs/throttler";
import { PricingService } from "../pricing/pricing.service";

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly pricingService: PricingService,
  ) {}

  @Public() // <--- Critical: Allow access without token
  @Post("signup")
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: "Register a new user" })
  @ApiResponse({ status: 201, description: "User successfully registered." })
  async signUp(@Body() dto: AuthDto) {
    return this.authService.signUp(dto);
  }

  @Public() // <--- Critical
  @HttpCode(HttpStatus.OK)
  @Post("login")
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: "Login user" })
  @ApiResponse({ status: 200, description: "Return access token." })
  async signIn(@Body() dto: AuthDto) {
    return this.authService.signIn(dto);
  }

  @Post("logout")
  @UseGuards(SupabaseAuthGuard) // <--- Requires login to logout
  @ApiOperation({ summary: "Logout user" })
  async signOut(@Req() req: RequestWithUser) {
    const token = req.headers.authorization?.split(' ')[1];
    return this.authService.signOut(token);
  }

  @Public()
  @Post("supabase-recover-password")
  @Throttle({ default: { limit: 3, ttl: 900000 } }) // 3 requests per 15 minutes
  @ApiOperation({ summary: "Initiate Supabase password recovery" })
  @ApiResponse({
    status: 200,
    description: "Password recovery email sent successfully.",
  })
  @ApiResponse({ status: 400, description: "Invalid email or user not found." })
  @ApiResponse({
    status: 429,
    description: "Too many requests. Please try again later.",
  })
  async supabasePasswordRecovery(@Body() dto: SupabaseRecoveryDto) {
    return this.authService.supabasePasswordRecovery(dto.email);
  }

  // ─────────────────────────────────────────────────────────────
  // TWO-FACTOR AUTHENTICATION (TOTP)
  // ─────────────────────────────────────────────────────────────

  @Get("2fa/status")
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "Get 2FA status for the user" })
  async get2FAStatus(@Req() req: RequestWithUser) {
    return this.authService.get2FAStatus(req.user.id);
  }

  @Get("2fa/setup")
  @UseGuards(SupabaseAuthGuard)
  @Throttle({ default: { limit: 5, ttl: 60000 } }) // Limit setup attempts
  @ApiOperation({ summary: "Start 2FA setup" })
  async setup2FA(@Req() req: RequestWithUser) {
    const canAccess = await this.pricingService.canAccess2FA(req.user.id);
    if (!canAccess) {
      throw new ForbiddenException(
        "Two-factor authentication access has been restricted for your account. Please contact support.",
      );
    }
    return this.authService.generate2FASecret(req.user);
  }

  @Post("2fa/activate")
  @UseGuards(SupabaseAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60000 } }) // Prevent brute-force activation
  @ApiOperation({ summary: "Activate 2FA" })
  async activate2FA(
    @Req() req: RequestWithUser,
    @Body() body: { secret: string; token: string },
  ) {
    return this.authService.activate2FA(req.user.id, body.secret, body.token);
  }

  @Post("2fa/deactivate")
  @UseGuards(SupabaseAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 60000 } }) // Extremely strict deactivation limit
  @ApiOperation({ summary: "Deactivate 2FA" })
  async deactivate2FA(
    @Req() req: RequestWithUser,
    @Body() body: { token: string },
  ) {
    return this.authService.deactivate2FA(req.user.id, body.token);
  }

  // ─────────────────────────────────────────────────────────────
  // ADMIN STEP-UP AUTHENTICATION
  // ─────────────────────────────────────────────────────────────

  @Post("admin/step-up")
  @UseGuards(SupabaseAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({
    summary: "Request a 15-minute admin elevation token by verifying 2FA",
  })
  @ApiResponse({
    status: 200,
    description: "Returns a short-lived elevation token for admin access.",
  })
  async requestAdminElevation(
    @Req() req: RequestWithUser,
    @Body() dto: AdminStepUpDto,
  ) {
    return this.authService.requestAdminElevation(req.user.id, dto.totpToken);
  }
}
