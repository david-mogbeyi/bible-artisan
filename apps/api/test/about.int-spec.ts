import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { ENV } from '../src/config/config.module';
import { loadEnv } from '../src/config/env';
import { createTestApp } from './app';

describe('GET /v1/about', () => {
  let app: INestApplication<Server>;
  beforeAll(async () => {
    app = await createTestApp(AppModule, {
      override: (builder) =>
        builder
          .overrideProvider(ENV)
          .useValue({ ...loadEnv(), SUPPORT_EMAIL: 'help@example.test', GOOGLE_CLIENT_ID: 'c' }),
    });
  });
  afterAll(async () => {
    await app.close();
  });

  it('tells anyone where to write, which services are used, and whose translations these are', async () => {
    const res = await request(app.getHttpServer()).get('/v1/about').expect(200);
    expect(res.body).toStrictEqual({
      supportEmail: 'help@example.test',
      services: ['google'],
      translations: [
        {
          id: expect.any(String),
          name: 'World English Bible',
          abbreviation: 'WEBP',
          attribution: 'World English Bible (WEB), public domain. Published by eBible.org.',
          noticeUrl: expect.stringMatching(/^https:\/\/ebible\.org\//),
        },
        {
          id: expect.any(String),
          name: 'American Standard Version',
          abbreviation: 'ASV',
          attribution: 'American Standard Version (1901), public domain. Published by eBible.org.',
          noticeUrl: expect.stringMatching(/^https:\/\/ebible\.org\//),
        },
      ],
    });
  });
});
