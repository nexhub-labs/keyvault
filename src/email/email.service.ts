// src/email/email.service.ts
import { Injectable, Logger, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Brevo from '@getbrevo/brevo';

@Injectable()
export class EmailService {
    private readonly logger = new Logger(EmailService.name);
    private readonly apiInstance: Brevo.TransactionalEmailsApi;

    constructor(private configService: ConfigService) {
        this.apiInstance = new Brevo.TransactionalEmailsApi();
        const apiKey = this.configService.get<string>('BREVO_API_KEY');
        if (apiKey) {
            this.apiInstance.setApiKey(Brevo.TransactionalEmailsApiApiKeys.apiKey, apiKey);
        } else {
            this.logger.warn('BREVO_API_KEY is not defined, email sending will fail');
        }
    }

    private async sendEmail(params: {
        to: string;
        subject: string;
        textContent: string;
        htmlContent?: string;
    }): Promise<void> {
        const sendSmtpEmail = new Brevo.SendSmtpEmail();

        const fromEmail = this.configService.get<string>('EMAIL_FROM_ADDRESS') || 'no-reply@keyvault.app';
        const fromName = this.configService.get<string>('EMAIL_FROM_NAME') || 'Keyvault';

        sendSmtpEmail.subject = params.subject;
        sendSmtpEmail.textContent = params.textContent;
        if (params.htmlContent) {
            sendSmtpEmail.htmlContent = params.htmlContent;
        }
        sendSmtpEmail.sender = { name: fromName, email: fromEmail };
        sendSmtpEmail.to = [{ email: params.to }];

        try {
            await this.apiInstance.sendTransacEmail(sendSmtpEmail);
            this.logger.log(`Email sent successfully to ${params.to}`);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            this.logger.error(`Failed to send email to ${params.to}: ${message}`);
            // In production, we might want to retry or handle this gracefully
            throw new InternalServerErrorException('Failed to send email');
        }
    }

    /**
     * Send an OTP code via email.
     */
    async sendOtpEmail(to: string, code: string): Promise<void> {
        await this.sendEmail({
            to,
            subject: 'Your KeyVault Recovery OTP',
            textContent: `Your one-time password is: ${code}. This code expires in 10 minutes.`,
            htmlContent: `
                <div style="font-family: sans-serif; padding: 20px; color: #333;">
                    <h2>KeyVault Security Code</h2>
                    <p>Your one-time password for recovery is:</p>
                    <h1 style="color: #4F46E5; letter-spacing: 5px;">${code}</h1>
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
    async sendSupabaseRecoveryEmail(to: string, recoveryLink: string): Promise<void> {
        await this.sendEmail({
            to,
            subject: 'Reset Your KeyVault Authentication Password',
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
    async sendMagicLinkEmail(to: string, magicLink: string, vaultOwnerEmail: string): Promise<void> {
        await this.sendEmail({
            to,
            subject: `KeyVault Recovery Request from ${vaultOwnerEmail}`,
            textContent: `${vaultOwnerEmail} has requested your help to recover their KeyVault. Approve here: ${magicLink}`,
            htmlContent: `
                <div style="font-family: sans-serif; padding: 20px; color: #333;">
                    <h2>KeyVault Recovery Request</h2>
                    <p><strong>${vaultOwnerEmail}</strong> has requested your help to recover their KeyVault access.</p>
                    <p>As a trusted contact, you can approve this request by clicking the button below:</p>
                    <a href="${magicLink}" style="display: inline-block; padding: 12px 24px; background-color: #4F46E5; color: white; text-decoration: none; border-radius: 6px; margin: 20px 0;">Approve Recovery</a>
                    <p>This link expires in 24 hours.</p>
                </div>
            `,
        });
    }
    /**
     * Send a security alert email (e.g. emergency access requested).
     */
    async sendSecurityAlert(to: string, type: string, metadata: Record<string, unknown>): Promise<void> {
        let subject = 'KeyVault Security Alert';
        let htmlContent = '';

        if (type === 'EMERGENCY_ACCESS_REQUESTED') {
            subject = 'IMPORTANT: Emergency Access Requested for your KeyVault';
            htmlContent = `
                <div style="font-family: sans-serif; padding: 20px; color: #333; border: 2px solid #F87171; border-radius: 8px;">
                    <h2 style="color: #DC2626;">Emergency Access Request</h2>
                    <p>A trusted contact (<strong>${metadata.contactEmail}</strong>) has requested emergency access to your KeyVault.</p>
                    <p><strong>A ${metadata.coolingOffHours}-hour cooling-off period has started.</strong> If you do not deny this request within this time, they will be granted access to your key shards.</p>
                    <div style="margin: 20px 0;">
                        <a href="${metadata.denyUrl}" style="display: inline-block; padding: 12px 24px; background-color: #DC2626; color: white; text-decoration: none; border-radius: 6px;">Deny Access Request</a>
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
    async sendTeamInvitation(to: string, teamName: string, inviterName: string, otpCode: string): Promise<void> {
        await this.sendEmail({
            to,
            subject: `Invitation to join team ${teamName} on KeyVault`,
            textContent: `${inviterName} has invited you to join the team ${teamName}. Your invitation code is: ${otpCode}`,
            htmlContent: `
                <div style="font-family: sans-serif; padding: 20px; color: #333;">
                    <h2>Team Invitation</h2>
                    <p><strong>${inviterName}</strong> has invited you to join the team <strong>${teamName}</strong>.</p>
                    <p>Use the following code to accept the invitation:</p>
                    <h1 style="color: #4F46E5; letter-spacing: 5px;">${otpCode}</h1>
                    <p>If you don't have an account, you will be prompted to create one.</p>
                </div>
            `,
        });
    }
}
