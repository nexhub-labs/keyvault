// src/email/email.service.ts
import {
  Injectable,
  Logger,
  InternalServerErrorException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Resend } from "resend";

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly resend: Resend;

  constructor(private configService: ConfigService) {
    const apiKey = this.configService.get<string>("RESEND_API_KEY");
    if (apiKey) {
      this.resend = new Resend(apiKey);
    } else {
      this.logger.error(
        "RESEND_API_KEY is not defined, email service cannot initialize",
      );
      throw new InternalServerErrorException(
        "RESEND_API_KEY is not configured in the environment",
      );
    }
  }

  private escapeHtml(str: string): string {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  private async sendEmail(params: {
    to: string;
    subject: string;
    textContent: string;
    htmlContent?: string;
  }): Promise<void> {
    const fromEmail =
      this.configService.get<string>("EMAIL_FROM_ADDRESS") ||
      "no-reply@keyvault.app";
    const fromName =
      this.configService.get<string>("EMAIL_FROM_NAME") || "Keyvault";

    const maxRetries = 3;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const { data, error } = await this.resend.emails.send({
          from: `${fromName} <${fromEmail}>`,
          to: [params.to],
          subject: params.subject,
          text: params.textContent,
          html: params.htmlContent,
        });

        if (error) {
          throw new Error(error.message);
        }

        this.logger.log(
          `Email sent successfully to ${params.to} (ID: ${data?.id})`,
        );
        return; // Exit on success
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unknown error";
        this.logger.error(
          `Attempt ${attempt} - Failed to send email to ${params.to}: ${message}`,
        );

        if (attempt === maxRetries) {
          throw new InternalServerErrorException(
            "Failed to send email after multiple attempts",
          );
        }

        // Exponential backoff: 1s, 2s...
        await new Promise((resolve) =>
          setTimeout(resolve, 1000 * Math.pow(2, attempt - 1)),
        );
      }
    }
  }

  /**
   * Send an OTP code via email.
   */
  async sendOtpEmail(to: string, code: string): Promise<void> {
    const safeCode = this.escapeHtml(code);
    await this.sendEmail({
      to,
      subject: "Your KeyVault Recovery OTP",
      textContent: `Your one-time password is: ${code}. This code expires in 10 minutes.`,
      htmlContent: `
                <div style="font-family: sans-serif; padding: 20px; color: #333;">
                    <h2>KeyVault Security Code</h2>
                    <p>Your one-time password for recovery is:</p>
                    <h1 style="color: #4F46E5; letter-spacing: 5px;">${safeCode}</h1>
                    <p>This code expires in 10 minutes.</p>
                    <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
                    <p style="font-size: 12px; color: #666;">If you didn't request this code, please ignore this email.</p>
                </div>
            `,
    });
  }

  /**
   * Send a Supabase password recovery email notification.
   */
  async sendSupabaseRecoveryEmail(
    to: string,
    recoveryLink: string,
  ): Promise<void> {
    await this.sendEmail({
      to,
      subject: "Reset Your KeyVault Authentication Password",
      textContent: `Reset your password by following this link: ${recoveryLink}`,
      htmlContent: `
                <div style="font-family: sans-serif; padding: 20px; color: #333;">
                    <h2>KeyVault Password Reset</h2>
                    <p>You've requested to reset your KeyVault authentication password.</p>
                    <a href="${recoveryLink}" style="display: inline-block; padding: 12px 24px; background-color: #4F46E5; color: white; text-decoration: none; border-radius: 6px; margin: 20px 0;">Reset Password</a>
                    <p>This link will expire in 1 hour.</p>
                    <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
                    <p style="font-size: 12px; color: #666;">If you didn't request this reset, your account remains secure.</p>
                </div>
            `,
    });
  }

  /**
   * Send a magic link to a trusted contact.
   */
  async sendMagicLinkEmail(
    to: string,
    magicLink: string,
    vaultOwnerEmail: string,
  ): Promise<void> {
    const safeOwnerEmail = this.escapeHtml(vaultOwnerEmail);
    const safeMagicLink = this.escapeHtml(magicLink);

    await this.sendEmail({
      to,
      subject: `KeyVault Recovery Request from ${vaultOwnerEmail}`,
      textContent: `${vaultOwnerEmail} has requested your help to recover their KeyVault. Approve here: ${magicLink}`,
      htmlContent: `
                <div style="font-family: sans-serif; padding: 20px; color: #333;">
                    <h2>KeyVault Recovery Request</h2>
                    <p><strong>${safeOwnerEmail}</strong> has requested your help to recover their KeyVault access.</p>
                    <p>As a trusted contact, you can approve this request by clicking the button below:</p>
                    <a href="${safeMagicLink}" style="display: inline-block; padding: 12px 24px; background-color: #4F46E5; color: white; text-decoration: none; border-radius: 6px; margin: 20px 0;">Approve Recovery</a>
                    <p>This link expires in 24 hours.</p>
                </div>
            `,
    });
  }
  /**
   * Send a security alert email (e.g. emergency access requested).
   */
  async sendSecurityAlert(
    to: string,
    type: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    let subject = "KeyVault Security Alert";
    let htmlContent = "";

    if (type === "EMERGENCY_ACCESS_REQUESTED") {
      const safeContactEmail = this.escapeHtml(String(metadata.contactEmail));
      const safeDenyUrl = this.escapeHtml(String(metadata.denyUrl));
      subject = "IMPORTANT: Emergency Access Requested for your KeyVault";
      htmlContent = `
                <div style="font-family: sans-serif; padding: 20px; color: #333; border: 2px solid #F87171; border-radius: 8px;">
                    <h2 style="color: #DC2626;">Emergency Access Request</h2>
                    <p>A trusted contact (<strong>${safeContactEmail}</strong>) has requested emergency access to your KeyVault.</p>
                    <p><strong>A ${metadata.coolingOffHours}-hour cooling-off period has started.</strong> If you do not deny this request within this time, they will be granted access to your key shards.</p>
                    <div style="margin: 20px 0;">
                        <a href="${safeDenyUrl}" style="display: inline-block; padding: 12px 24px; background-color: #DC2626; color: white; text-decoration: none; border-radius: 6px;">Deny Access Request</a>
                    </div>
                    <p style="font-size: 14px; color: #666;">If you recognize this request and wish to allow it, no further action is required.</p>
                </div>
            `;
    }

    await this.sendEmail({
      to,
      subject,
      textContent: `Security Alert: ${type}. Please check your account.`,
      htmlContent,
    });
  }

  /**
   * Send a Team Invitation email.
   */
  async sendTeamInvitation(
    to: string,
    teamName: string,
    inviterName: string,
    otpCode: string,
  ): Promise<void> {
    const safeTeamName = this.escapeHtml(teamName);
    const safeInviterName = this.escapeHtml(inviterName);
    const safeOtpCode = this.escapeHtml(otpCode);

    await this.sendEmail({
      to,
      subject: `Invitation to join team ${teamName} on KeyVault`,
      textContent: `${inviterName} has invited you to join the team ${teamName}. Your invitation code is: ${otpCode}`,
      htmlContent: `
                <div style="font-family: sans-serif; padding: 20px; color: #333;">
                    <h2>Team Invitation</h2>
                    <p><strong>${safeInviterName}</strong> has invited you to join the team <strong>${safeTeamName}</strong>.</p>
                    <p>Use the following code to accept the invitation:</p>
                    <h1 style="color: #4F46E5; letter-spacing: 5px;">${safeOtpCode}</h1>
                    <p>If you don't have an account, you will be prompted to create one.</p>
                </div>
            `,
    });
  }

  /**
   * Send a 2FA reset OTP code.
   */
  async sendTwoFactorResetOtp(to: string, code: string): Promise<void> {
    const safeCode = this.escapeHtml(code);
    await this.sendEmail({
      to,
      subject: "Emergency 2FA Reset Code - Keyvault",
      textContent: `Your 2FA reset code is: ${code}. This code expires in 10 minutes. Use this code along with your Recovery Key to disable 2FA.`,
      htmlContent: `
                <div style="font-family: sans-serif; padding: 20px; color: #333; border: 2px solid #F87171; border-radius: 8px;">
                    <h2 style="color: #DC2626;">Emergency 2FA Reset</h2>
                    <p>A request was made to reset your Two-Factor Authentication using a Recovery Key.</p>
                    <p>Use the following code to authorize this action:</p>
                    <h1 style="color: #DC2626; letter-spacing: 5px; font-family: monospace;">${safeCode}</h1>
                    <p>This code expires in 10 minutes.</p>
                    <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
                    <p style="font-size: 12px; color: #666;">If you did not initiate this reset, your account may be at risk. Change your password immediately.</p>
                </div>
            `,
    });
  }
}
