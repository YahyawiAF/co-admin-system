import { NestFactory, Reflector } from '@nestjs/core';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { json, urlencoded } from 'express';
import * as compression from 'compression';
import { AppModule } from './app.module';
import { ClassSerializerInterceptor, ValidationPipe } from '@nestjs/common';
import { InlineImagesInterceptor, unlinkImagesMiddleware } from '../common/inline-images';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  // Profile / product photos are sent as data URLs; default 100kb is too small.
  app.use(json({ limit: '15mb' }));
  app.use(urlencoded({ extended: true, limit: '15mb' }));
  app.use(unlinkImagesMiddleware);
  // JSON lists are ~7× smaller gzipped; phones on 4G load the Journal much faster
  app.use(compression());

  if (process.env.GLOBAL_PREFIX) {
    app.setGlobalPrefix(process.env.GLOBAL_PREFIX);
  }

  app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
  // Images first = outermost: it rewrites the answer after the serializer has removed hidden fields
  app.useGlobalInterceptors(
    new InlineImagesInterceptor(),
    new ClassSerializerInterceptor(app.get(Reflector)),
  );

  const config = new DocumentBuilder()
    .setTitle('Greenarrow SMTP Stats Collector Backend')
    .setDescription('Connector Backend APIs')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, document);

  // Browsers re-ask CORS before every authed call unless told to remember it (Chrome caps at 2 h)
  app.enableCors({ maxAge: 86400 });
  const port = Number(process.env.PORT) || 5000;

  await app.listen(port);
}
bootstrap();
