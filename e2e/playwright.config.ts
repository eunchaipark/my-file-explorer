import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  outputDir: '../node_modules/.e2e',
  fullyParallel: true,
  workers: 4,
  // GitHub의 컴퓨터는 빠르기가 그때그때 달라서, 속도는 재지 않고 늦어서 실패한 것은 다시 해 본다.
  retries: process.env.CI ? 2 : 0,
  testIgnore: ['installed.spec.ts', ...(process.env.CI ? ['speed.spec.ts'] : [])],
  timeout: 20_000,
  expect: { timeout: 4_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:1420',
    viewport: { width: 1280, height: 800 },
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
  },
  // 처음 빌드할 때는 앱에 담을 사용 조건을 모으느라 Windows용 부품까지 내려받는다.
  webServer: { command: 'npx vite build && npx vite preview --port 1420 --strictPort', cwd: '..', url: 'http://localhost:1420', reuseExistingServer: true, timeout: 240_000 },
});
