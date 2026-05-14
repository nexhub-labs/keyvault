import {
  IsEnum,
  IsNumber,
  IsString,
  validateSync,
  IsOptional,
  IsInt,
  Min,
  Max,
} from "class-validator";
import { plainToInstance } from "class-transformer";

enum Environment {
  Development = "development",
  Production = "production",
  Test = "test",
}

class EnvironmentVariables {
  @IsEnum(Environment)
  @IsOptional()
  NODE_ENV!: Environment;

  @IsString()
  KEYVAULT_DATABASE_URL!: string;

  @IsNumber()
  @IsOptional()
  KEYVAULT_PORT!: number;

  @IsString()
  SUPABASE_URL!: string;

  @IsString()
  SUPABASE_KEY!: string;

  @IsString()
  SUPABASE_SERVICE_ROLE_KEY!: string;

  @IsString()
  TWO_FACTOR_ENCRYPTION_KEY!: string;

  // Resend Configuration
  @IsString()
  RESEND_API_KEY!: string;

  @IsString()
  @IsOptional()
  EMAIL_FROM_NAME!: string;

  @IsString()
  @IsOptional()
  EMAIL_FROM_ADDRESS!: string;

  // Stripe Configuration
  @IsString()
  STRIPE_SECRET_KEY!: string;

  @IsString()
  STRIPE_WEBHOOK_SECRET!: string;

  @IsString()
  STRIPE_PRICE_ID_INDIVIDUAL_MONTHLY!: string;

  @IsString()
  STRIPE_PRICE_ID_INDIVIDUAL_ANNUAL!: string;

  @IsString()
  STRIPE_PRICE_ID_FAMILY_MONTHLY!: string;

  @IsString()
  STRIPE_PRICE_ID_FAMILY_ANNUAL!: string;

  @IsString()
  STRIPE_PRICE_ID_TEAM_MONTHLY!: string;

  @IsString()
  STRIPE_PRICE_ID_TEAM_ANNUAL!: string;

  // Paystack Configuration
  @IsString()
  PAYSTACK_SECRET_KEY!: string;

  @IsString()
  PAYSTACK_WEBHOOK_SECRET!: string;

  @IsString()
  PAYSTACK_PLAN_INDIVIDUAL_MONTHLY!: string;

  @IsString()
  PAYSTACK_PLAN_INDIVIDUAL_ANNUAL!: string;

  @IsString()
  PAYSTACK_PLAN_FAMILY_MONTHLY!: string;

  @IsString()
  PAYSTACK_PLAN_FAMILY_ANNUAL!: string;

  @IsString()
  PAYSTACK_PLAN_TEAM_MONTHLY!: string;

  @IsString()
  PAYSTACK_PLAN_TEAM_ANNUAL!: string;

  // Frontend Configuration
  @IsString()
  KEYVAULT_WEB_PROD_URL!: string;

  @IsString()
  @IsOptional()
  KEYVAULT_WEB_DEV_URL!: string;

  // WebAuthn / Passkey Configuration
  @IsString()
  @IsOptional()
  WEBAUTHN_RP_ID!: string;

  @IsString()
  @IsOptional()
  WEBAUTHN_ORIGIN!: string;

  @IsString()
  AUDIT_LOG_SECRET!: string;

  @IsString()
  SUPERADMIN_SECRET_TOKEN!: string;

  @IsString()
  X_API_KEY!: string;

  @IsString()
  @IsOptional()
  LEGACY_TWO_FACTOR_KEYS!: string;

  @IsString()
  HASH_PEPPER!: string;

  @IsString()
  SALT_HMAC_KEY!: string;

  // Redis (optional — omit for single-instance / dev; required for multi-instance)
  @IsString()
  @IsOptional()
  REDIS_HOST?: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  @IsOptional()
  REDIS_PORT?: number;
}

export function validate(config: Record<string, unknown>) {
  const validatedConfig = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    throw new Error(errors.toString());
  }
  return validatedConfig;
}
