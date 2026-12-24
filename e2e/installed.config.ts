import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/** 설치한 앱은 하나뿐이라 한 번에 하나씩 돌린다. */
export default defineConfig({
  ...base,
  testMatch: 'installed.spec.ts',
  testIgnore: undefined,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 180_000,
  expect: { timeout: 10_000 },
  webServer: process.platform === 'win32' ? undefined : base.webServer,
});
