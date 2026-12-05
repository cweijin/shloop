import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';

const envPath = resolve(import.meta.dirname, '../../.env');
if (existsSync(envPath)) process.loadEnvFile(envPath);
const app = await NestFactory.create<NestExpressApplication>(AppModule);
app.useBodyParser('json', { limit: '5mb' });
app.enableCors();
app.setGlobalPrefix('api');
const config = new DocumentBuilder().setTitle('Shloop API').setVersion('1').build();
SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, config));
await app.listen(Number(process.env.PORT || 3000));
