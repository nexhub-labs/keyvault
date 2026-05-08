import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { ConfigService } from "@nestjs/config";
import { setupCors } from "../cors/cors";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { Logger } from "@nestjs/common";
import { setupApp } from "./app.setup";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const configService = app.get(ConfigService);

  // Shared setup: security headers, sanitization, validation, API key seeding
  await setupApp(app);

  const port = configService.get<number>("KEYVAULT_PORT") || 3000;

  // Swagger Documentation (dev/test only)
  const env = configService.get<string>("NODE_ENV") || "development";
  if (["development", "test"].includes(env)) {
    const config = new DocumentBuilder()
      .setTitle("KeyVault API")
      .setDescription(
        "Secure password generation and storage API by Nexhub Labs",
      )
      .setVersion("1.0")
      .build();

    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup("docs", app, document);
    Logger.log(`Swagger documentation: http://localhost:${port}/docs`);
  }

  // CORS
  setupCors(app, configService);

  await app.listen(port);

  Logger.log(`Application is running on: http://localhost:${port}`);
}
bootstrap();
