import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createClient, SupabaseClient, User } from "@supabase/supabase-js";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import { UserKeys, UserKeysDocument } from "../schemas/user-keys.schema";

@Injectable()
export class SupabaseService implements OnModuleInit {
  private supabase!: SupabaseClient;
  private adminClient!: SupabaseClient;

  constructor(
    private configService: ConfigService,
    @InjectModel(UserKeys.name) private userKeysModel: Model<UserKeysDocument>,
  ) { }
  private readonly logger = new Logger(SupabaseService.name);

  onModuleInit() {
    const url = this.configService.get<string>("SUPABASE_URL");
    const key = this.configService.get<string>("SUPABASE_KEY");
    const serviceKey = this.configService.get<string>(
      "SUPABASE_SERVICE_ROLE_KEY",
    );

    if (!url || !key) {
      throw new Error("SUPABASE_URL and SUPABASE_KEY must be configured");
    }

    this.supabase = createClient(url, key);

    if (serviceKey) {
      this.adminClient = createClient(url, serviceKey);
    } else {
      throw new Error(
        "SUPABASE_SERVICE_ROLE_KEY not configured. Admin client cannot be initialized.",
      );
    }
  }

  getClient() {
    return this.supabase;
  }

  getAdminClient() {
    if (!this.adminClient) {
      throw new Error(
        "Supabase Admin Client not initialized. Missing SERVICE_ROLE_KEY.",
      );
    }
    return this.adminClient;
  }

  /**
   * Initiates Supabase password recovery for a user
   * @param email - User's email address
   * @param redirectTo - URL to redirect to after password reset (optional)
   * @returns Promise with recovery response
   */
  async initiatePasswordRecovery(email: string) {
    // this.logger.log('Supabase password recovery called with:', { email });

    const environment =
      this.configService.get<string>("NODE_ENV") || "development";
    // this.logger.log('Environment:', environment);

    const prodUrl = this.configService.get<string>("KEYVAULT_WEB_PROD_URL");
    const devUrl = this.configService.get<string>("KEYVAULT_WEB_DEV_URL");
    // this.logger.log('Config URLs:', { prodUrl, devUrl });

    const defaultRedirectUrl = `${environment === "production" ? prodUrl : devUrl}/reset-password`;

    // this.logger.log('Final redirect URL:', defaultRedirectUrl);

    const { data, error } = await this.supabase.auth.resetPasswordForEmail(
      email,
      {
        redirectTo: defaultRedirectUrl,
      },
    );

    // this.logger.log('Supabase response:', { data, error });

    if (error) {
      // this.logger.error('Supabase error:', error);
      throw error;
    }

    return {
      success: true,
      message: "Password recovery email sent successfully",
      data,
    };
  }

  async checkHealth() {
    try {
      // Lightweight check to see if Supabase is reachable
      const { error } = await this.supabase.auth.getSession();
      return {
        status: (error ? "unhealthy" : "healthy") as "healthy" | "unhealthy",
        error: error ? error.message : null,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      return {
        status: "unhealthy" as const,
        error: message,
      };
    }
  }

  async getUserByEmail(email: string) {
    // Optimized for Production:
    // 1. Lookup the userId from our local indexed MongoDB collection
    // This is O(1) instead of Supabase's O(n) listUsers()
    const userKey = await this.userKeysModel
      .findOne({ email: email.toLowerCase() })
      .exec();

    if (userKey) {
      const { data, error } =
        await this.getAdminClient().auth.admin.getUserById(userKey.userId);
      if (!error && data?.user) return data.user;
    }

    // 2. Fallback (e.g. for users who haven't set up keys yet or migration)
    // Note: listUsers() should be used sparingly in production
    const { data, error } = await this.getAdminClient().auth.admin.listUsers();
    if (error) {
      this.logger.error(`Failed to list users: ${error.message}`);
      return null;
    }
    return (data.users || []).find(
      (u: User) => u.email?.toLowerCase() === email.toLowerCase(),
    );
  }
}
