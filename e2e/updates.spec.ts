/** 새 버전을 알리고, 받아서 설치하고, 하던 그대로 다시 켜지는지 본다. 서버도 서명도 진짜고, 설치 프로그램만 가짜다. */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { App } from './app';
import { expect, test } from './app';

const NEW = '0.2.9';
const SETUP = Buffer.alloc(400_000, 'MZ 설치 프로그램');

let keys: string;
let publicKey: string;
let otherKey: string;

const cli = (...args: string[]) => execFileSync('npx', ['tauri', 'signer', ...args], { cwd: join(import.meta.dirname, '..'), stdio: 'pipe' });

/** 배포할 때와 똑같이 서명한다. */
function sign(content: Buffer, version: string): string {
  const file = join(keys, `setup-${version}-${content.length}.exe`);
  writeFileSync(file, content);
  cli('sign', '-f', join(keys, 'key'), '-p', '', '--app-version', version, file);
  return readFileSync(`${file}.sig`, 'utf8');
}

test.beforeAll(() => {
  keys = mkdtempSync('/tmp/explorer-keys-');
  cli('generate', '--ci', '-w', join(keys, 'key'));
  cli('generate', '--ci', '-w', join(keys, 'other'));
  publicKey = readFileSync(join(keys, 'key.pub'), 'utf8');
  otherKey = readFileSync(join(keys, 'other.pub'), 'utf8');
});
test.afterAll(() => rmSync(keys, { recursive: true, force: true }));

interface Release {
  version?: string;
  signature?: string;
  /** 설치 파일을 보내는 방법. 없으면 한 번에 다 보낸다. */
  send?: (answer: ServerResponse) => void;
}

/** GitHub를 대신하는 서버 */
async function serve(release: Release | null) {
  const asked: string[] = [];
  const server = createServer((request, answer) => {
    asked.push(request.url!);
    if (!release) return void answer.writeHead(404).end();
    if (request.url === '/setup.exe') {
      answer.writeHead(200, { 'content-length': SETUP.length });
      return release.send ? release.send(answer) : void answer.end(SETUP);
    }
    const { port } = server.address() as AddressInfo;
    answer.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      version: release.version ?? NEW, notes: '- 첫째로 바뀐 점\n- 둘째로 바뀐 점', pub_date: '2026-12-23T00:00:00Z',
      platforms: { 'linux-x86_64': { signature: release.signature ?? sign(SETUP, NEW), url: `http://127.0.0.1:${port}/setup.exe` } },
    }));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/latest.json`;
  return { asked, url, close: () => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }) };
}

const env = (app: App, url: string, key = publicKey) => ({
  EXPLORER_UPDATES: url, EXPLORER_UPDATE_KEY: key, EXPLORER_VERSION: '0.2.0', EXPLORER_INSTALLER: app.path('받은 설치 파일.exe'),
});
const card = (app: App) => app.page.locator('.side-update');
const settings = async (app: App) => {
  await app.page.getByRole('button', { name: '더보기' }).first().click();
  await app.menu('설정').click();
};

test('새 버전이 나오면 알리고, 한 번 누르면 받아서 설치하고 하던 그대로 다시 켜진다', async ({ app }) => {
  const server = await serve({});
  app.files({ 'A/가.txt': '가', 'B/나.txt': '나' });
  await app.start(env(app, server.url));
  // 지난번 창을 되살리지 않는 설정이어도, 업데이트하느라 꺼진 것은 이어 간다.
  await settings(app);
  await app.page.getByText('앱을 켤 때 지난번 창과 탭 되살리기').click();
  await app.page.getByRole('button', { name: '닫기' }).last().click();
  await app.go(app.path('A'));
  await app.page.keyboard.press('Control+t');
  await app.go(app.path('B'));
  await expect(app.row('나.txt')).toBeVisible();

  await expect(card(app)).toContainText(`새 버전 ${NEW}`, { timeout: 8_000 });
  await app.page.waitForTimeout(700);
  await card(app).getByRole('button', { name: '업데이트' }).click();
  await expect(app.page.getByRole('dialog')).toContainText('새 버전을 설치합니다');
  await app.over();
  expect(readFileSync(app.path('받은 설치 파일.exe')).equals(SETUP)).toBe(true);

  await app.stop();
  await app.start({ ...env(app, server.url), EXPLORER_VERSION: NEW });
  await expect(app.toast()).toHaveText(`${NEW} 버전으로 업데이트했습니다`);
  await expect(app.row('나.txt')).toBeVisible();
  await expect(app.page.getByRole('tab')).toHaveCount(2);
  // 같은 버전을 다시 권하지 않는다.
  await expect.poll(() => server.asked.filter((url) => url === '/latest.json').length, { timeout: 8_000 }).toBeGreaterThan(2);
  await app.page.waitForTimeout(300);
  await expect(card(app)).toHaveCount(0);

  // 알리는 것은 한 번뿐이고, 그다음부터는 설정대로 홈에서 시작한다.
  await app.restart({ ...env(app, server.url), EXPLORER_VERSION: NEW });
  await expect(app.page.getByRole('tab')).toHaveCount(1);
  await expect(app.toast()).toHaveCount(0);
  await server.close();
});

test('옮기던 파일이 있으면 다 옮길 때까지 기다리고, 그동안 그만둘 수 있다', async ({ app }) => {
  const server = await serve({});
  app.files({ 'A/큰 파일.bin': 200_000_000, 'B/': '' });
  await app.start(env(app, server.url));
  await expect(card(app)).toBeVisible({ timeout: 8_000 });
  const started = app.next<{ id: number }[]>('jobs');
  await app.invoke('transfer', { mode: 'copy', paths: [app.path('A/큰 파일.bin')], dir: app.path('B') });
  await app.invoke('pause_job', { id: (await started)[0]!.id, paused: true });
  await expect(app.page.locator('.jobs')).toContainText('일시 정지');
  await card(app).getByRole('button', { name: '업데이트' }).click();
  await expect(card(app)).toContainText('하던 작업이 끝나면 설치합니다');
  await card(app).getByRole('button', { name: '업데이트 취소' }).click();
  await expect(card(app)).toContainText(`새 버전 ${NEW}`);
  await expect(app.toast()).toHaveCount(0);

  await card(app).getByRole('button', { name: '업데이트' }).click();
  await expect(card(app)).toContainText('하던 작업이 끝나면 설치합니다');
  expect(app.has('받은 설치 파일.exe')).toBe(false);
  await app.page.getByRole('button', { name: '계속' }).click();
  await app.over();
  expect(app.has('받은 설치 파일.exe')).toBe(true);
  expect(readFileSync(app.path('B/큰 파일.bin')).length).toBe(200_000_000);
  await server.close();
});

test('내려받는 만큼 막대가 차고, 그만두면 처음으로 돌아온다', async ({ app }) => {
  // 절반만 보내고 기다린다.
  const server = await serve({ send: (answer) => void answer.write(SETUP.subarray(0, SETUP.length / 2)) });
  await app.start(env(app, server.url));
  await expect(card(app)).toBeVisible({ timeout: 8_000 });
  await card(app).getByRole('button', { name: '업데이트' }).click();
  await expect(card(app)).toContainText('내려받는 중 50%');
  await expect(card(app).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
  await card(app).getByRole('button', { name: '업데이트 취소' }).click();
  await expect(card(app)).toContainText(`새 버전 ${NEW}`);
  await expect(app.toast()).toHaveCount(0);
  // 다른 서버에서 끊긴 것은 알린다.
  await card(app).getByRole('button', { name: '업데이트' }).click();
  await expect(card(app)).toContainText('내려받는 중 50%');
  await server.close();
  await expect(app.toast()).toHaveText('업데이트를 내려받지 못했습니다. 인터넷 연결을 확인해 주세요');
  await expect(card(app)).toContainText(`새 버전 ${NEW}`);
  expect(app.has('받은 설치 파일.exe')).toBe(false);
});

for (const [name, release, key] of [
  ['다른 열쇠로 서명한 것', () => ({}), () => otherKey],
  ['내용이 바뀐 것', () => ({ signature: sign(Buffer.concat([SETUP, Buffer.from('!')]), NEW) }), () => publicKey],
  ['옛 버전을 새 버전이라고 속인 것', () => ({ version: '0.9.0' }), () => publicKey],
] as [string, () => Release, () => string][]) {
  test(`${name}은 설치하지 않는다`, async ({ app }) => {
    const server = await serve(release());
    await app.start(env(app, server.url, key()));
    await expect(card(app)).toBeVisible({ timeout: 8_000 });
    await card(app).getByRole('button', { name: '업데이트' }).click();
    await expect(app.toast()).toHaveText('받은 파일이 이 앱의 업데이트가 맞는지 확인하지 못해 설치하지 않았습니다');
    await expect(card(app)).toContainText('새 버전');
    expect(app.has('받은 설치 파일.exe')).toBe(false);
    await server.close();
  });
}

test('설정에서 직접 확인하고, 자동으로 확인하지 않게 할 수 있다', async ({ app }) => {
  const release: Release = { version: '0.2.0' };
  const server = await serve(release);
  await app.start(env(app, server.url));
  await expect.poll(() => server.asked.length, { timeout: 8_000 }).toBe(1);
  let dialog = app.page.getByRole('dialog');
  await settings(app);
  await expect(dialog).toContainText('버전 0.2.0');
  await dialog.getByRole('button', { name: '업데이트 확인' }).click();
  await expect(dialog).toContainText('최신 버전입니다');
  await dialog.getByText('새 버전 자동으로 확인').click();
  release.version = NEW;

  // 끄면 켤 때도 물어보지 않는다.
  await app.restart(env(app, server.url));
  dialog = app.page.getByRole('dialog');
  const before = server.asked.length;
  await app.page.waitForTimeout(1_500);
  expect(server.asked.length).toBe(before);
  await expect(card(app)).toHaveCount(0);
  await settings(app);
  await dialog.getByRole('button', { name: '업데이트 확인' }).click();
  await expect(dialog).toContainText(`${NEW} 버전이 나왔습니다`);
  await expect(dialog.getByRole('list', { name: '바뀐 점' }).getByRole('listitem')).toHaveText(['첫째로 바뀐 점', '둘째로 바뀐 점']);
  await expect(card(app)).toContainText(`새 버전 ${NEW}`);
  await server.close();
});

test('확인하지 못한 까닭은 직접 눌렀을 때만 알린다', async ({ app }) => {
  const missing = await serve(null);
  await app.start(env(app, missing.url));
  await expect.poll(() => missing.asked.length, { timeout: 8_000 }).toBe(1);
  await app.page.waitForTimeout(300);
  await expect(app.toast()).toHaveCount(0);
  const dialog = app.page.getByRole('dialog');
  await settings(app);
  await dialog.getByRole('button', { name: '업데이트 확인' }).click();
  await expect(dialog).toContainText('배포한 버전을 찾지 못했습니다');
  await missing.close();
  await dialog.getByRole('button', { name: '업데이트 확인' }).click();
  await expect(dialog).toContainText('인터넷에 연결하지 못했습니다');
});

test('직접 빌드한 앱은 아무 데도 물어보지 않는다', async ({ app }) => {
  await app.start();
  await settings(app);
  const dialog = app.page.getByRole('dialog');
  await expect(dialog).toContainText('직접 빌드한 앱이라 새 버전을 확인하지 않습니다');
  await expect(dialog.getByRole('button', { name: '업데이트 확인' })).toHaveCount(0);
  await expect(dialog.getByText('새 버전 자동으로 확인')).toHaveCount(0);
});

test('앱에 들어 있는 공개 프로그램과 그 사용 조건을 설정에서 본다', async ({ app }) => {
  await app.start();
  const { page } = app;
  await page.getByRole('button', { name: '더보기' }).first().click();
  await app.menu('설정').click();
  await page.locator('.setting', { hasText: '오픈 소스 고지' }).getByRole('button', { name: '보기' }).click();
  const text = page.getByRole('document', { name: '오픈 소스 고지' });
  // 화면에 쓴 것, 문서 엔진과 그 안에 든 것, 글꼴, 핵심에 쓴 것
  for (const name of ['react ', '@rhwp/core ', '@silurus/ooxml ', 'pretendard ', 'tauri ', 'calamine ']) await expect(text).toContainText(name);
  await expect(text).toContainText('Permission is hereby granted, free of charge');
  // 시험에만 쓰는 것은 앱에 들어가지 않는다.
  await expect(text).not.toContainText('@playwright/test ');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '설정' })).toBeVisible();
});
