import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { json, urlencoded } from 'body-parser';
import * as express from 'express';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Enable CORS globally
  app.use(json({ limit: '50mb' }));
  app.use(urlencoded({ limit: '50mb', extended: true }));
  app.enableCors({
    origin: [
      'http://127.0.0.1:3000',
      'http://localhost:3000',                // Local development
      'http://127.0.0.1:3002',
      'http://localhost:3002',                // OMS Admin local port when 3000 is used
      'http://localhost:5173',
      'https://admin-f2fintech.netlify.app',  // Admin portal on Netlify
      'https://web.f2fintech.in',
      'https://admin.f2fintech.in',          // API domain on EC2
      'https://f2fintech.com',
      'https://lendgrid-server.onrender.com',
      'https://lendgrid.in',
      'https://lendgrid.netlify.app'
    ],
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    allowedHeaders: ['Content-Type', 'Authorization', 'x-access-token', 'userrole', 'CompanyId', 'companyid'],
    credentials: true,  // Enable credentials (cookies/auth headers)
  });
  app.use(express.json());

  // Listen on port 3001 on all network interfaces
  await app.listen(3001, '0.0.0.0');
}

bootstrap();