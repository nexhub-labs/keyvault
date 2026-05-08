// api/index.ts — Vercel serverless entry point.
// Uses the same shared setup as main.ts to avoid duplication.
import { VercelRequest, VercelResponse, VercelApiHandler as Handler } from '@vercel/node';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { ConfigService } from '@nestjs/config';
import { setupCors } from './../cors/cors';
import { setupApp } from '../src/app.setup';

let cachedServer: Handler | null = null;

async function bootstrapServer(): Promise<Handler> {
  if (!cachedServer) {
    const app = await NestFactory.create(AppModule, { bodyParser: false });
    const configService = app.get(ConfigService);

    // Shared setup: security headers, sanitization, validation, API key seeding
    await setupApp(app);

    // CORS
    setupCors(app, configService);

    await app.init();
    cachedServer = app.getHttpAdapter().getInstance() as Handler;
  }
  return cachedServer;
}

const handler: Handler = async (req: VercelRequest, res: VercelResponse) => {
  try {
    const server = await bootstrapServer();
    return server(req, res);
  } catch (error) {
    console.error('Vercel Handler Error:', error);
    res.status(500).json({ error: 'Internal Server Error', message: (error as Error).message });
  }
};

export default handler;
