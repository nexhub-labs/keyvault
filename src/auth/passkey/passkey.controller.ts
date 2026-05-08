import { Controller, Post, Body, Get, Req, UseGuards } from "@nestjs/common";
import { PasskeyService } from "./passkey.service";
import type {
  PasskeyRegistrationBody,
  PasskeyAuthenticationBody,
} from "./passkey.service";
import { ApiTags, ApiOperation } from "@nestjs/swagger";
import {
  SupabaseAuthGuard,
  RequestWithUser,
} from "../../security/supabase-auth.guard";

@ApiTags("passkeys")
@Controller("auth/passkeys")
export class PasskeyController {
  constructor(private readonly passkeyService: PasskeyService) {}

  @Get("register-options")
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "Get registration options for a new passkey" })
  async getRegistrationOptions(@Req() req: RequestWithUser) {
    return this.passkeyService.getRegistrationOptions({
      id: req.user.id,
      email: req.user.email,
    });
  }

  @Post("verify-registration")
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "Verify and save a new passkey" })
  async verifyRegistration(
    @Req() req: RequestWithUser,
    @Body() body: PasskeyRegistrationBody,
  ) {
    return this.passkeyService.verifyRegistration(req.user.id, body);
  }

  @Get("auth-options")
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({
    summary: "Get authentication options for an existing passkey",
  })
  async getAuthenticationOptions(@Req() req: RequestWithUser) {
    return this.passkeyService.getAuthenticationOptions(req.user.id);
  }

  @Post("verify-auth")
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "Verify a passkey authentication challenge" })
  async verifyAuthentication(
    @Req() req: RequestWithUser,
    @Body() body: PasskeyAuthenticationBody,
  ) {
    return this.passkeyService.verifyAuthentication(req.user.id, body);
  }

  @Get("list")
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "List all registered passkeys for the user" })
  async listPasskeys(@Req() req: RequestWithUser) {
    return this.passkeyService.listPasskeys(req.user.id);
  }

  @Post("delete")
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "Delete (revoke) a registered passkey" })
  async deletePasskey(
    @Req() req: RequestWithUser,
    @Body("credentialID") credentialID: string,
  ) {
    return this.passkeyService.deletePasskey(req.user.id, credentialID);
  }
}
