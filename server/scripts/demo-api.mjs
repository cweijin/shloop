import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from '../dist/app.module.js';

// The regular server entry point does not accept a bind address. Use its production
// application module and API settings, with an explicit listener for the recording.
const app = await NestFactory.create(AppModule);
app.useBodyParser('json', { limit: '5mb' });
app.enableCors();
app.setGlobalPrefix('api');
const config = new DocumentBuilder().setTitle('Shloop API').setVersion('1').build();
SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, config));
await app.listen(Number(process.env.PORT), process.argv[2]);
