// src/app.setup.ts — Shared bootstrap setup for both local and Vercel deployments.
// This is the SINGLE SOURCE OF TRUTH for app configuration.
import { INestApplication, ValidationPipe, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import helmet from "helmet";
import { SanitizationInterceptor } from "./security/sanitization/sanitization.interceptor";
import { ApiKeyService } from "./security/api-key.service";

/**
 * Configures security, validation, sanitization, and seeds system data.
 * Called from both main.ts (local) and api/index.ts (Vercel).
 */
export async function setupApp(app: INestApplication): Promise<void> {
  // 1. Security Headers
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: [],
      },
    },
  }));

  // 2. Trust the first proxy hop so Express computes request.ip correctly.
  app.getHttpAdapter().getInstance().set('trust proxy', 1);

  // 3. Global Sanitization
  const sanitizationInterceptor = app.get(SanitizationInterceptor);
  app.useGlobalInterceptors(sanitizationInterceptor);

  // 4. Global Validation Pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // 5. Seed system API key from env into DB (idempotent)
  const apiKeyService = app.get(ApiKeyService);
  await apiKeyService.seedSystemKey();

  Logger.log("App setup complete (security, validation, API key seeding).");
}
