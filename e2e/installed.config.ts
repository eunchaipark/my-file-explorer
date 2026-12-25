import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * 설치한 앱은 하나뿐이라 한 번에 하나씩 돌린다.
 * GitHub의 Windows는 화면이 1024×768이다. 리눅스에서도 그만큼 좁은 창으로 눌러 보아야, 배포할 때가 되어서야 알게 되는 일이 없다.
 */
export default defineConfig({
  ...base,
  use: { ...base.use, viewport: { width: 1008, height: 720 } },
  testMatch: 'installed.spec.ts',
  testIgnore: undefined,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 180_000,
  expect: { timeout: 10_000 },
  webServer: process.platform === 'win32' ? undefined : base.webServer,
});
