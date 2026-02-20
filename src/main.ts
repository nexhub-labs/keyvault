import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ConfigService } from '@nestjs/config';
import { setupCors } from '../cors/cors'; // Ensure path is correct relative to src
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger, ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { SanitizationService } from './security/sanitization/sanitization.service';
import { SanitizationInterceptor } from './security/sanitization/sanitization.interceptor';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const configService = app.get(ConfigService);

  // 0. Setup Security Headers
  app.use(helmet());

  // 1. Setup Global Sanitization
  const sanitizationService = app.get(SanitizationService);
  const sanitizationInterceptor = app.get(SanitizationInterceptor);
  app.useGlobalInterceptors(sanitizationInterceptor);

  // 2. Setup Global Validation Pipe
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  }));

  // 2. Configure Swagger Documentation
  const config = new DocumentBuilder()
    .setTitle('KeyVault API')
    .setDescription('Secure password generation and storage API by Nexhub Labs')
    .setVersion('1.0')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, document);

  // 3. Setup CORS
  setupCors(app, configService);

  // 4. Start Server
  const port = configService.get<number>('KEYVAULT_PORT') || 3000;
  await app.listen(port);

  Logger.log(`Application is running on: http://localhost:${port}`);
  Logger.log(`Swagger documentation: http://localhost:${port}/docs`);
}
bootstrap();
