// api/index.ts
import { VercelRequest, VercelResponse, VercelApiHandler as Handler } from '@vercel/node';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { ConfigService } from '@nestjs/config';
import { setupCors } from './../cors/cors';

let cachedServer: Handler | null = null;

async function bootstrapServer(): Promise<Handler> {
  if (!cachedServer) {
    // Disable bodyParser so Nest can handle it natively
    const app = await NestFactory.create(AppModule, { bodyParser: false });
    const configService = app.get(ConfigService);
    setupCors(app, configService); // Apply your CORS configuration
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
