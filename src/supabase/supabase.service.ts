import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient, User } from '@supabase/supabase-js';

@Injectable()
export class SupabaseService implements OnModuleInit {
    private supabase!: SupabaseClient;

    constructor(private configService: ConfigService) { }
    private readonly logger = new Logger(SupabaseService.name);

    onModuleInit() {
        const url = this.configService.get<string>('SUPABASE_URL');
        const key = this.configService.get<string>('SUPABASE_KEY');
        if (!url || !key) {
            throw new Error('SUPABASE_URL and SUPABASE_KEY must be configured');
        }
        this.supabase = createClient(url, key);
    }

    getClient() {
        return this.supabase;
    }

    /**
     * Initiates Supabase password recovery for a user
     * @param email - User's email address
     * @param redirectTo - URL to redirect to after password reset (optional)
     * @returns Promise with recovery response
     */
    async initiatePasswordRecovery(email: string) {
        try {
            // this.logger.log('Supabase password recovery called with:', { email });

            const environment = this.configService.get<string>('NODE_ENV') || 'development';
            // this.logger.log('Environment:', environment);

            const prodUrl = this.configService.get<string>('KEYVAULT_WEB_PROD_URL');
            const devUrl = this.configService.get<string>('KEYVAULT_WEB_DEV_URL');
            // this.logger.log('Config URLs:', { prodUrl, devUrl });

            const defaultRedirectUrl = `${environment === 'production' ? prodUrl : devUrl}/reset-password`;

            // this.logger.log('Final redirect URL:', defaultRedirectUrl);

            const { data, error } = await this.supabase.auth.resetPasswordForEmail(email, {
                redirectTo: defaultRedirectUrl
            });

            // this.logger.log('Supabase response:', { data, error });

            if (error) {
                // this.logger.error('Supabase error:', error);
                throw error;
            }

            return {
                success: true,
                message: 'Password recovery email sent successfully',
                data
            };
        } catch (error) {
            // this.logger.error('Password recovery error:', error);
            throw error;
        }
    }

    async checkHealth() {
        try {
            // Lightweight check to see if Supabase is reachable
            const { error } = await this.supabase.auth.getSession();
            return {
                status: (error ? 'unhealthy' : 'healthy') as 'healthy' | 'unhealthy',
                error: error ? error.message : null
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            return {
                status: 'unhealthy' as const,
                error: message
            };
        }
    }

    async getUserByEmail(email: string) {
        // Requires SERVICE_ROLE_KEY to work for user lookup
        const { data, error } = await this.supabase.auth.admin.listUsers();
        if (error) {
            this.logger.error(`Failed to list users: ${error.message}`);
            return null;
        }
        return (data.users || []).find((u: User) => u.email === email);
    }
}
