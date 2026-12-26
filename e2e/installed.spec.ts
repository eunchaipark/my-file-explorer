/**
 * 방금 만든 설치 파일을 진짜 Windows에 설치하고, 사람이 하듯 켜서 눌러 본다. 배포할 때 GitHub가 돌린다.
 *
 * 설치된 앱, 사용자 계정, 공유 폴더를 건드리므로 쓰고 있는 컴퓨터에서는 돌리지 않는다.
 * 리눅스에서는 다른 시험처럼 창만 가짜인 앱으로 돌아서, 누르는 순서가 맞는지를 본다.
 */

import { chromium, expect, test as base, type Browser } from '@playwright/test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, utimesSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { App, look, shown } from './app';
import {
  captureWindow, closeChrome, closeExplorers, desktopFolder, effects, explorers, folderSettings, front, openChrome, openFromProgram, openInDialog, openInExplorer,
  openOnDesktop, powershell, shootDesktop, SHOTS, unzipByExplorer, wheel, winE, zipByExplorer,
} from './desktop';
import { docx, hangul, pptx, xlsx } from './documents';
import { pdf, png, scenery, video } from './made';
import { fileSize } from '../src/lib/format';

const WINDOWS = process.platform === 'win32';
const ROOT = join(import.meta.dirname, '..');
const NAME = '나만의 파일 탐색기';
const PROGRAM = 'my-file-explorer.exe';
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };
/** 배포한 다음에는 바로 앞 버전을 설치해, 업데이트 버튼으로 이 버전이 되는지 본다. */
const { EXPLORER_PREVIOUS: previous, LOCALAPPDATA = '', APPDATA = '' } = process.env;
const DATA = join(APPDATA, 'kr.my-file-explorer');
/** 앱의 화면을 밖에서 누를 때 드나드는 곳 */
const PORT = 9333;
const DOOR = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'Bareun-s3cret';

const run = (program: string, ...args: string[]) => execFileSync(program, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
/** 지울 것이 없어도 괜찮을 때 */
const attempt = (program: string, ...args: string[]) => void spawnSync(program, args);
/** 방금 만든 설치 파일. 배포한 다음에는 바로 앞 버전의 것 */
/** 만들고 바꾼 지 `days`일이 지난 것으로 적는다. Windows에는 만든 날짜가 따로 있다. */
function aged(path: string, days: number) {
  if (WINDOWS) {
    powershell(`$at = (Get-Date).AddDays(-${days})
      foreach ($one in @(Get-ChildItem -LiteralPath '${path}' -Recurse -Force) + @(Get-Item -LiteralPath '${path}')) {
        $one.CreationTime = $at; $one.LastWriteTime = $at; $one.LastAccessTime = $at
      }`);
    return;
  }
  const at = Date.now() / 1000 - days * 86400;
  const inside = statSync(path).isDirectory() ? (readdirSync(path, { recursive: true }) as string[]) : [];
  for (const one of [...inside, '']) utimesSync(join(path, one), at, at);
}

function setup(): string {
  const built = join(ROOT, 'src-tauri/target/release/bundle/nsis');
  return previous ? resolve(previous) : join(built, readdirSync(built).find((file) => file.endsWith(`_${version}_x64-setup.exe`))!);
}

/** 라이브러리를 쓰지 않는 가장 작은 Android 앱 */
const MAIN = 'app/src/main/java/kr/example/budget/Main.java';
const main = (body: string) => `package kr.example.budget;\n\npublic class Main extends android.app.Activity {\n    ${body}\n}\n`;
const BUDGET = {
  'settings.gradle': `pluginManagement { repositories { google(); mavenCentral() } }
dependencyResolutionManagement { repositories { google(); mavenCentral() } }
include ':app'
`,
  'gradle.properties': 'org.gradle.jvmargs=-Xmx2g\n',
  'app/build.gradle': `plugins { id 'com.android.application' version '8.13.0' }
android {
    namespace = 'kr.example.budget'
    compileSdk = 36
    defaultConfig { minSdk = 24; targetSdk = 36; versionCode = 1; versionName = '1.0' }
}
`,
  'app/src/main/AndroidManifest.xml': `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="가계부">
        <activity android:name=".Main" android:exported="true">
            <intent-filter><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent-filter>
        </activity>
    </application>
</manifest>
`,
  [MAIN]: main('int count = 3;'),
};
/** 리눅스에서는 정해 둔 대로 적고 만드는 것으로 바꿔, 누르는 순서만 본다. */
const PRETEND = `#!/bin/sh
case "$1" in
assembleDebug)
  if grep -q '"셋"' ${MAIN}; then
    echo "$PWD/${MAIN}:4: error: incompatible types: String cannot be converted to int"
    echo "BUILD FAILED in 1s"
    exit 1
  fi
  mkdir -p app/build/outputs/apk/debug && echo apk > app/build/outputs/apk/debug/app-debug.apk ;;
assembleRelease) mkdir -p app/build/outputs/apk/release && echo apk > app/build/outputs/apk/release/app-release-unsigned.apk ;;
esac
echo "BUILD SUCCESSFUL in 1s"
`;

class Installed extends App {
  private browser!: Browser;
  /** 마지막으로 켠 때 */
  startedAt = 0;

  override async start() {
    this.startedAt = Date.now();
    spawn(join(LOCALAPPDATA, NAME, PROGRAM), { detached: true, stdio: 'ignore' }).unref();
    await this.attach();
  }

  /** 켜진 앱의 화면에 붙는다. */
  async attach() {
    await expect(async () => {
      this.browser = await chromium.connectOverCDP(DOOR);
      this.page = this.browser.contexts()[0]!.pages()[0]!;
      await this.page.waitForSelector('.shell', { timeout: 5_000 });
    }).toPass({ timeout: 60_000 }).catch((error: Error) => {
      // 켜지지 않은 것인지, 켜졌는데 붙지 못한 것인지 알 수 있게 한다.
      shootDesktop('붙지 못했을 때');
      const running = powershell(`
        Get-CimInstance Win32_Process -Filter "Name='${PROGRAM}' OR Name='msedgewebview2.exe'" | % { "$($_.ProcessId) $($_.CommandLine)" }
        Get-Process | ? MainWindowTitle | % { "창: $($_.ProcessName) — $($_.MainWindowTitle)" }`);
      throw new Error(`앱의 화면에 붙지 못했습니다. 그때 켜져 있던 것:\n${running}`, { cause: error });
    });
    this.page.on('pageerror', (error) => this.problems.push(String(error.stack ?? error)));
    this.page.on('console', (message) => message.type() === 'error' && this.problems.push(message.text()));
  }

  /** 화면이 사라질 때까지 기다린다. */
  override over = () => new Promise<void>((done) => {
    if (this.browser.isConnected()) this.browser.once('disconnected', () => done());
    else done();
  });

  override async restart() {
    await this.page.waitForTimeout(700);
    await this.stop();
    await this.start();
  }

  override async stop() {
    await this.page.locator('[data-close]').click();
    await Installed.ended();
  }

  static async kill() {
    attempt('taskkill', '/f', '/t', '/im', PROGRAM);
    await Installed.ended();
  }

  /** 화면을 그리던 WebView2까지 다 끝날 때까지 기다린다. */
  private static async ended() {
    const running = async () => run('tasklist', '/nh', '/fi', `imagename eq ${PROGRAM}`).includes(PROGRAM)
      || fetch(`${DOOR}/json/version`).then(() => true, () => false);
    await expect.poll(running, { timeout: 60_000 }).toBe(false);
  }
}

/** Windows에서는 설치한 앱의 화면을 쓰므로 브라우저를 따로 띄우지 않는다. */
const start = WINDOWS ? base.extend({ context: async ({}, use) => use(undefined as never) }) : base;

const test = start.extend<{ app: App; shoot: (name: string) => Promise<void> }>({
  app: async ({ context }, use) => {
    const home = mkdtempSync(join(WINDOWS ? homedir() : '/tmp', 'explorer 시험 '));
    const app = WINDOWS ? new Installed(undefined as never, home) : new App(context, home);
    app.files({ 'Desktop/': '', 'Documents/': '', 'Downloads/': '' });
    // 앞의 시험에서 쓰던 기록을 지우고 처음부터 시작한다.
    if (WINDOWS) rmSync(DATA, { recursive: true, force: true });
    await use(app);
    if (WINDOWS) {
      // GitHub의 컴퓨터는 한 번 쓰고 버리므로 치우지 않는다. 공유했던 폴더는 앱이 끝난 뒤에도 한동안 지워지지 않는다.
      await Installed.kill();
    } else {
      await app.stop();
      rmSync(home, { recursive: true, force: true });
    }
    expect(app.problems, '화면에서 난 오류').toEqual([]);
  },
  /** Windows에서는 창의 테두리까지 보이게 바탕화면째로 찍고, 안 되면 창의 안쪽만 찍는다. */
  shoot: async ({ app }, use) => use(async (name) => {
    await app.settled();
    if (!WINDOWS || !shootDesktop(name)) await app.page.screenshot({ path: join(SHOTS, `${name}.png`) });
  }),
});

test.beforeAll(() => {
  if (!WINDOWS) return;
  if (!process.env.CI) throw new Error('설치된 앱과 계정을 바꾸는 시험이라 GitHub의 컴퓨터에서만 돌립니다');
  run(setup(), '/S');
  // GitHub는 모든 것을 관리자 권한으로 돌린다. 그렇게 켠 앱의 WebView2는 환경 변수를 보지 않고 컴퓨터 전체의 설정만 본다.
  run('reg', 'add', 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments',
    '/v', PROGRAM, '/t', 'REG_SZ', '/d', `--remote-debugging-port=${PORT}`, '/f');
});

if (previous) {
  // 배포한 직후에는 GitHub가 잠깐 앞 버전을 최신이라고 답한다. 새 버전과 앞 버전을 번갈아 답하기도 해서, 여러 번 이어서 새 버전이라고 할 때까지 기다린다.
  test.beforeAll(async () => {
    const latest = `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/releases/latest/download/latest.json`;
    const served = async () => ((await (await fetch(latest)).json()) as { version: string }).version;
    let times = 0;
    const again = async () => (times = (await served().catch(() => null)) === version ? times + 1 : 0);
    await expect.poll(again, { timeout: 170_000, intervals: [2000] }).toBeGreaterThanOrEqual(8);
  });

  test('버튼 하나로 새 버전이 되고, 하던 그대로 다시 켜진다', async ({ app, shoot }) => {
    app.files({ 'A/가.txt': '가' });
    await app.start();
    await app.go(app.path('A'));
    await expect(app.row('가.txt')).toBeVisible();
    const card = app.page.locator('.side-update');
    // 앱은 한 번 물어보면 여섯 시간 뒤에야 다시 묻는다. 그래도 앞 버전이라고 들었으면 사람이 하듯 설정에서 다시 물어본다.
    const comes = () => expect(card).toContainText(`새 버전 ${version}`, { timeout: 30_000 });
    await comes().catch(async () => {
      await app.page.getByRole('button', { name: '더보기' }).first().click();
      await app.menu('설정').click();
      await app.page.getByRole('dialog').getByRole('button', { name: '업데이트 확인' }).click();
      await comes();
      await app.page.keyboard.press('Escape');
    });
    await shoot('업데이트 전');
    const over = app.over();
    await card.getByRole('button', { name: '업데이트' }).click();
    await over;
    // 설치 프로그램이 다시 켠 앱이다.
    await (app as Installed).attach();
    await expect(app.toast()).toHaveText(`${version} 버전으로 업데이트했습니다`);
    await expect(app.row('가.txt')).toBeVisible();
    await shoot('업데이트 후');
  });
} else {
  test('켜면 첫 화면이 뜨고, 파일을 만들고 옮기고 지운 것이 진짜로 된다', async ({ app, shoot }) => {
    app.files({ 'A/가.txt': '가', 'A/나.txt': '나', 'B/': '' });
    await app.start();
    const { page } = app;
    for (const name of ['바탕화면', '다운로드', '문서', '휴지통']) await expect(app.side(name)).toBeVisible();
    if (WINDOWS) await expect(app.side('(C:)')).toContainText(/\d(GB|TB)/);
    // 이 컴퓨터는 화면이 작다. 그래도 맨 위의 탭 줄이 화면 안에 있다.
    expect(await page.evaluate(() => screenY)).toBeGreaterThanOrEqual(0);
    await shoot('첫 화면');

    await app.go(app.path('A'));
    await expect.poll(() => app.names()).toEqual(['가.txt', '나.txt']);
    await page.keyboard.press('Control+Shift+n');
    await page.getByLabel('새 이름').fill('자료');
    await page.keyboard.press('Enter');
    await expect(app.row('자료')).toBeVisible();
    expect(app.has('A/자료')).toBe(true);

    await app.row('가.txt').click();
    await page.keyboard.press('Control+c');
    await app.go(app.path('B'));
    await page.keyboard.press('Control+v');
    await expect(app.row('가.txt')).toBeVisible();
    expect(app.read('B/가.txt')).toBe('가');

    await app.go(app.path('A'));
    await app.row('나.txt').click();
    await page.keyboard.press('Delete');
    await expect(app.row('나.txt')).toHaveCount(0);
    expect(app.has('A/나.txt')).toBe(false);
    await page.keyboard.press('Control+z');
    await expect(app.row('나.txt')).toBeVisible();
    expect(app.read('A/나.txt')).toBe('나');
    await app.row('나.txt').click({ button: 'right' });
    await expect(app.menu('이름 변경')).toBeVisible();
    await shoot('폴더와 메뉴');
    await page.keyboard.press('Escape');

    // 다른 프로그램이 만든 것도 저절로 보인다.
    app.files({ 'A/밖에서 만든 것.txt': '' });
    await expect(app.row('밖에서 만든 것.txt')).toBeVisible();

    const width = async () => Math.round((await app.page.locator('.sidebar').boundingBox())!.width);
    const [before, line] = [await width(), (await page.getByRole('separator', { name: '왼쪽 패널의 너비' }).boundingBox())!];
    await page.mouse.move(line.x + 4, 400);
    await page.mouse.down();
    await page.mouse.move(line.x + 64, 400, { steps: 6 });
    await page.mouse.up();
    expect(await width(), '선을 끈 만큼 넓어진다').toBe(before + 60);
    await app.restart();
    await expect(app.row('밖에서 만든 것.txt')).toBeVisible();
    expect(await width(), '다시 켜도 그 너비다').toBe(before + 60);
  });

  test('Windows의 애니메이션 효과를 꺼 두어도 메뉴와 스크롤이 부드럽게 움직인다', async ({ app }) => {
    app.files(Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`많은 것/${i}.txt`, ''])));
    if (WINDOWS) effects(false);
    await app.start();
    const { page } = app;
    // 시험 도구는 화면에 붙으면서 이 설정을 덮어쓴다.
    await page.emulateMedia({ reducedMotion: null });
    if (WINDOWS) expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), '정말로 꺼졌는지').toBe(true);
    await app.go(app.path('많은 것'));
    await expect(app.row('0.txt')).toBeVisible();
    await app.row('0.txt').click({ button: 'right' });
    await expect(page.locator('.menu')).toHaveCSS('animation-duration', '0.2s');
    await page.keyboard.press('Escape');
    await app.settled();

    // 목록은 여러 장에 걸쳐 내려간다. WebView2는 휠을 돌릴 때도 같은 설정을 따른다.
    const passed = (glide: boolean) => page.evaluate((glide) => new Promise<number[]>((done) => {
      const scroller = document.querySelector('.scroller')!;
      const tops: number[] = [];
      const start = performance.now();
      const look = () => {
        if (tops.at(-1) !== Math.round(scroller.scrollTop)) tops.push(Math.round(scroller.scrollTop));
        if (performance.now() - start < 2000) requestAnimationFrame(look);
        else done(tops);
      };
      look();
      if (glide) scroller.scrollBy({ top: 400, behavior: 'smooth' });
    }), glide);
    const tops = await passed(true);
    expect(tops.at(-1)).toBe(400);
    expect(tops.length, `지나간 자리: ${tops.join(' ')}`).toBeGreaterThan(5);
    if (!WINDOWS) return;
    // 진짜 휠은 바탕화면이 있어야 돌아가므로, 어떻게 움직였는지 적어만 둔다.
    const rolled = passed(false);
    wheel();
    console.log(`진짜 휠로 지나간 자리: ${(await rolled).join(' ')}`);
    effects(true);
  });

  test('파일을 열지 않고 내용을 본다', async ({ app, shoot }) => {
    const ext = WINDOWS ? 'mp4' : 'webm';
    app.files({
      '볼 것/가.png': png(640, 400), [`볼 것/나.${ext}`]: video(ext), '볼 것/다.pdf': pdf(['제주 여행\n들를 곳과 비용', '동백꽃을 본 곳']),
      // ‘곳,비용’과 ‘제주,30’을 옛 한글 방식(CP949)으로 적은 것
      '볼 것/라.csv': Buffer.from('b0f72cbaf1bfeb0d0ac1a6c1d62c33300d0a', 'hex'),
      '볼 것/마.md': '# 제주 여행\n\n![바다](가.png)\n', '볼 것/바.txt': '첫 줄\n둘째 줄\n',
    });
    await app.start();
    const { page } = app;
    await app.go(app.path('볼 것'));
    const view = shown(page);
    const next = () => page.keyboard.press('ArrowRight');
    await look(app, '가.png');
    await expect(view.locator('img')).toHaveJSProperty('naturalWidth', 640);
    await shoot('그림 미리보기');

    await next();
    const film = view.locator('video');
    await expect(film).toHaveJSProperty('videoWidth', 160);
    await page.locator('.pill').getByRole('button', { name: '재생' }).click();
    await expect.poll(() => film.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0.5);

    await next();
    const paper = page.locator('.paper').first();
    await expect(paper.locator('.textLayer')).toContainText('제주 여행');
    const ink = () => paper.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      return data.filter((value, i) => i % 4 === 0 && value < 128).length;
    });
    await expect.poll(ink).toBeGreaterThan(100);
    await shoot('PDF 미리보기');

    await next();
    await expect(view.locator('.sheet-cell')).toHaveText(['제주', '30']);
    await next();
    await expect(view.locator('h1')).toHaveText('제주 여행');
    await expect(view.locator('article img')).toHaveJSProperty('naturalWidth', 640);
    await next();
    await expect(view).toContainText('둘째 줄');
    // 메모장처럼 진짜로 여는 프로그램의 이름이 나온다.
    if (WINDOWS) await expect(page.locator('.open-with')).toContainText(/로 열기/);
    await shoot('글 미리보기');
    await page.keyboard.press('Escape');

    // 보고 있는 파일도 옮기거나 지울 수 있다.
    await look(app, `나.${ext}`);
    await page.locator('.pill').getByRole('button', { name: '재생' }).click();
    renameSync(app.path(`볼 것/나.${ext}`), app.path(`볼 것/옮긴 것.${ext}`));
    await expect(page.locator('.preview')).toContainText('파일을 찾을 수 없습니다');
    await page.keyboard.press('Escape');
    await expect(app.row(`옮긴 것.${ext}`)).toBeVisible();
  });

  test('한글과 오피스가 없는 컴퓨터에서도 문서를 보고, 큰 문서의 첫 쪽이 나오기까지 걸린 시간을 적는다', async ({ app, shoot }) => {
    // GitHub의 컴퓨터는 그림을 그리는 장치가 없어 느리다. 얼마나 걸렸는지는 마지막에 적는다.
    test.setTimeout(420_000);
    const patient = { timeout: 60_000 };
    const text = '제주의 바람은 하루에도 몇 번씩 방향을 바꾼다. 우리는 아침 일찍 숙소를 나서 동쪽 해안을 따라 걸었고, 점심 무렵에는 작은 항구에 닿았다.';
    const rows = [['날짜', '장소', '할 일'], ['10월 2일', '성산', '일출 보기'], ['10월 3일', '우도', '자전거 타기']];
    const old = (name: string) => readFileSync(join(import.meta.dirname, 'files', name));
    /** 거의 줄어들지 않는 그림. 하나가 3MB를 넘는다. */
    const grainy = (seed: number) => png(1200, 900, (x, y) => [0, 1, 2].map((i) => (Math.sin((x * 1200 + y * 900 * 1201) * 12.9898 + seed * 78.233 + i) * 43758.5453) % 1 * 127 + 128) as [number, number, number]);
    const pictures = [1, 2, 3].map((seed) => ({ picture: grainy(seed), width: 480, height: 360 }));
    app.files({
      '볼 것/1.hwp': hangul([[text, { rows }, { text: '둘째 날에는 섬으로 간다.', note: '배는 한 시간마다 있다.' }], ['비용']], { header: '여행 모임' }),
      '볼 것/2.hwpx': hangul([[text, { rows }], ['비용']], { as: 'hwpx' }),
      '볼 것/3.docx': docx([{ heading: '가을 여행' }, text, { rows }, { text: '둘째 날에는 섬으로 간다.', note: '배는 한 시간마다 있다.' }], { header: '여행 모임' }),
      '볼 것/4.pptx': pptx([{ title: '새 메뉴 제안', lines: ['자몽 에이드', '값은 5,500원'], back: 'FFF3E0', notes: '여름에 낸다.' }, { title: '재료', table: rows }]),
      '볼 것/5.xlsx': xlsx({ 매출: { rows: [[{ value: '지점별 매출', style: 'title' }], ['서울', { value: 1_250_000, style: 'money' }], ['부산', { value: 830_000, style: 'money' }]], widths: [14, 14] }, '주문 목록': { rows: [['주문']] } }),
      '볼 것/6.doc': old('trip.doc'), '볼 것/7.ppt': old('menu.ppt'), '볼 것/8.xls': old('sales.xls'), '볼 것/9.xlsb': old('sales.xlsb'),
      '큰 것/가.hwp': hangul([[text, ...pictures], [text]]), '큰 것/나.docx': docx([text, ...pictures]),
      '큰 것/다.pptx': pptx(pictures.map(({ picture }, i) => ({ title: `${i + 1}번째 장`, picture: { file: picture, x: 80, y: 200, width: 480, height: 360 } }))),
      '큰 것/라.xlsx': xlsx({ 주문: { rows: Array.from({ length: 30_000 }, (_, i) => [i + 1, `손님 ${i + 1}`, { value: (i * 37) % 1000, style: 'money' as const }, text.slice(i % 40)]) } }),
    });
    await app.start();
    const { page } = app;
    const view = shown(page);
    await app.go(app.path('볼 것'));
    await look(app, '1.hwp');
    const layer = view.locator('.textLayer').first();
    for (const [name, words] of [['한글 문서', '둘째 날에는 섬으로 간다'], ['한글 문서(hwpx)', '자전거 타기'], ['워드 문서', '둘째 날에는 섬으로 간다'], ['PPT', '자몽 에이드']] as const) {
      await expect(layer).toContainText(words, patient);
      await shoot(name);
      await page.keyboard.press('ArrowRight');
    }
    // 엑셀은 그림이라 고른 칸의 합계로 본다.
    const tabs = page.getByRole('tablist', { name: '시트' }).getByRole('tab');
    await expect(tabs).toHaveText(['매출', '주문 목록'], patient);
    await expect(view.locator('.cells canvas').first()).toBeVisible(patient);
    await page.keyboard.press('Control+a');
    await expect(page.locator('.pill')).toContainText('2,080,000');
    await shoot('엑셀');
    await page.keyboard.press('Escape');
    await page.keyboard.press('ArrowRight');
    await expect(layer).toContainText('첫날은 성산에서', patient);
    await shoot('옛 워드 문서');
    await page.keyboard.press('ArrowRight');
    await expect(view.locator('.words')).toContainText('여름 음료 세 가지', patient);
    await page.keyboard.press('ArrowRight');
    await expect(tabs.first()).toBeVisible(patient);
    await shoot('옛 엑셀 파일');
    await page.keyboard.press('ArrowRight');
    await expect(view.locator('.sheet-cell').first()).toBeVisible();
    await page.keyboard.press('Escape');

    // 아이콘으로 보면 첫 쪽이 그림으로 나온다.
    await page.keyboard.press('Control+Shift+2');
    for (const name of ['1.hwp', '3.docx', '4.pptx', '5.xlsx']) {
      const picture = app.row(name).locator('.miniature > img').first();
      await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth), patient).toBeGreaterThan(40);
    }
    await shoot('문서의 축소판');

    await app.go(app.path('큰 것'));
    await page.keyboard.press('Control+Shift+6');
    // 창이 넓으면 고르기만 해도 오른쪽 패널이 같은 문서를 작게 그린다. 그것이 끝나고 잰다.
    const beside = await page.evaluate(() => window.innerWidth >= 1080);
    const lines: string[] = [];
    for (const round of ['처음', '다시']) {
      for (const name of ['가.hwp', '나.docx', '다.pptx', '라.xlsx']) {
        await app.row(name).click();
        if (beside) await expect(page.locator('.panel .small-take[data-look="ready"]'), `${name}의 작은 미리보기`).toHaveCount(1, patient);
        await page.waitForTimeout(1000);
        const since = Date.now();
        await page.keyboard.press('Space');
        await expect(view.locator('.paper canvas, .cells canvas').first()).toBeVisible(patient);
        lines.push(`${name} ${fileSize(readFileSync(app.path(`큰 것/${name}`)).length)}, ${round}: ${Date.now() - since}ms`);
        await page.keyboard.press('Escape');
        await expect(page.locator('.preview')).toHaveCount(0);
      }
    }
    console.log(lines.join('\n'));
  });

  test('트리와 단, 축소판, 하위 폴더까지 한꺼번에 보기가 진짜 폴더에서 된다', async ({ app, shoot }) => {
    app.files({
      '일/가/나/깊은.txt': '깊은 곳', '일/가/바다.png': png(800, 600, scenery(200)), '일/가/제주.pdf': pdf(['제주 여행']), '일/메모.txt': '메모',
    });
    await app.start();
    const { page } = app;
    await app.go(app.path('일'));
    await page.keyboard.press('Control+Shift+9');
    for (const name of ['가', '나']) await app.row(name).locator('[data-twist]').click();
    await expect.poll(() => app.names()).toEqual(['가', '나', '깊은.txt', '바다.png', '제주.pdf', '메모.txt']);
    // 펼친 안쪽이 바뀌면 따라 바뀐다.
    app.files({ '일/가/나/새것.txt': '' });
    await expect(app.row('새것.txt')).toBeVisible();
    await shoot('트리');

    await page.keyboard.press('Control+Shift+0');
    for (const name of ['가', '나']) await app.row(name).click();
    for (const name of ['깊은.txt', '바다.png', '메모.txt']) await expect(app.row(name)).toBeVisible();
    await shoot('단');

    await app.go(app.path('일'));
    await page.keyboard.press('Control+Shift+h');
    await expect(page.locator('.status')).toContainText('파일 5개');
    app.files({ '일/가/나/또 새것.txt': '' });
    await expect(page.locator('.status')).toContainText('파일 6개');
    await shoot('하위 폴더까지 한꺼번에');

    await app.go(app.path('일/가'));
    await page.keyboard.press('Control+Shift+2');
    for (const name of ['바다.png', '제주.pdf']) {
      const picture = app.row(name).locator('.miniature > img').first();
      await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth), { timeout: 30_000 }).toBeGreaterThan(40);
    }
    await shoot('축소판');
  });

  test('파일이 많은 폴더에서 누르고, 화면이 바뀌기까지 걸린 시간을 적는다', async ({ app }) => {
    app.files({
      ...Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`많은 것/자료 ${String(i).padStart(4, '0')}.${['xlsx', 'txt', 'pdf', 'hwp'][i % 4]}`, '내용'])),
      ...Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`사진 폴더/${i}.png`, png(640, 420, scenery(i / 200))])),
      '많은 것/가 안쪽/속.txt': '',
    });
    await app.start();
    // 처음 켤 때는 처음에만 하는 일이 섞이므로 다시 켜서 잰다.
    await app.restart();
    const { page } = app;
    const lines: string[] = [];
    if (app instanceof Installed) {
      const painted = await page.evaluate(() => performance.getEntriesByName('first-contentful-paint').map(({ startTime }) => performance.timeOrigin + startTime));
      for (const at of painted) lines.push(`켜서 첫 화면이 보일 때까지: ${Math.round(at - app.startedAt)}ms`);
    }
    await page.evaluate(() => performance.setResourceTimingBufferSize(20_000));

    /** 누른 때부터 `shown`이 보일 때까지와, 그 앞뒤로 화면이 가장 길게 멈춘 시간 */
    const timed = async (name: string, act: () => Promise<unknown>, shown: string) => {
      await page.waitForTimeout(500);
      await page.evaluate((shown) => {
        const ready = new Function(`return ${shown}`) as () => boolean;
        const seen = { pressed: 0, before: 0, worst: 0, took: 0 };
        for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(type, (event) => (seen.pressed ||= event.timeStamp), { capture: true, once: true });
        Object.assign(window, {
          __timed: new Promise<number[]>((done, fail) => {
            const since = performance.now();
            const look = (now: number) => {
              if (now - since > 20_000) return fail(new Error('20초를 기다려도 보이지 않았습니다'));
              if (seen.pressed && seen.before) seen.worst = Math.max(seen.worst, now - seen.before);
              seen.before = now;
              if (seen.pressed && !seen.took && ready()) seen.took = performance.now() - seen.pressed;
              if (seen.took && now - seen.pressed > seen.took + 400) done([seen.took, seen.worst]);
              else requestAnimationFrame(look);
            };
            requestAnimationFrame(look);
          }),
        });
      }, shown);
      await act();
      const [took, worst] = await page.evaluate(() => (window as unknown as { __timed: Promise<number[]> }).__timed)
        .catch((error: Error) => { throw new Error(name, { cause: error }); });
      lines.push(`${name}: ${Math.round(took!)}ms, 가장 길게 멈춘 시간 ${Math.round(worst!)}ms`);
    };
    const press = (key: string) => () => page.keyboard.press(key);
    const has = (text: string) => `document.querySelector('.status')?.textContent.includes(${JSON.stringify(text)})`;
    const menus = (count: number, text = '') => `document.querySelectorAll('.menu').length === ${count} && [...document.querySelectorAll('.menu')].at(-1).textContent.includes(${JSON.stringify(text)})`;
    const mode = (name: string) => `document.querySelector('.pane [data-mode="${name}"]') !== null`;

    await app.go(app.home);
    await timed('파일 3,000개인 폴더 열기', () => app.row('많은 것').dblclick(), has('3,001개'));
    await timed('뒤로', press('Alt+ArrowLeft'), `!(${has('3,001개')})`);
    await timed('앞으로', press('Alt+ArrowRight'), has('3,001개'));
    await timed('모두 고르기', press('Control+a'), has('3,001개 선택'));
    await timed('하나 고르기', () => app.row('자료 0003.hwp').click(), `!(${has('3,001개 선택')})`);
    await timed('오른쪽 클릭 메뉴', () => app.row('자료 0003.hwp').click({ button: 'right' }), menus(1, '이름 변경'));
    for (const [name, inside] of [['다른 프로그램', '고르기'], ['다른 폴더로', '이동']] as const) {
      // ‘다른 프로그램’은 Windows에만 있다.
      if (await app.menu(name).count()) await timed(`옆 메뉴 ‘${name}’`, () => app.menu(name).hover(), menus(2, inside));
    }
    await press('Escape')();
    await press('Escape')();
    await expect(page.locator('.menu')).toHaveCount(0);
    for (const [name, key, shown] of [['트리로', 'Control+Shift+9', 'tree'], ['아이콘으로', 'Control+Shift+2', 'large'], ['목록으로', 'Control+Shift+6', 'details']] as const) {
      await timed(`${name} 보기`, press(key), mode(shown));
    }
    await timed('새 탭', press('Control+t'), `document.querySelectorAll('.tab').length === 2`);
    await timed('탭 닫기', press('Control+w'), `document.querySelectorAll('.tab').length === 1`);

    await app.go(app.path('사진 폴더'));
    await timed('사진 폴더를 아이콘으로 처음 볼 때 그림 여덟 개', press('Control+Shift+2'), `[...document.querySelectorAll('.miniature > img')].filter((image) => image.naturalWidth > 0).length >= 8`);
    const middle = (await page.locator('.pane-body').boundingBox())!;
    await page.mouse.move(middle.x + middle.width / 2, middle.y + middle.height / 2);
    await timed('사진 폴더에서 휠', async () => {
      for (let i = 0; i < 15; i++) await page.mouse.wheel(0, 240);
    }, `document.querySelector('.scroller').scrollTop > 1000`);

    // 명령마다 핵심이 대답하는 데 걸린 시간. 느린 차례로 적는다.
    const asked = await page.evaluate(() => performance.getEntriesByType('resource')
      .filter(({ name }) => name.includes('ipc.localhost/')).map(({ name, duration }) => [decodeURIComponent(name.split('/').pop()!), duration] as const));
    const commands = [...Map.groupBy(asked, ([name]) => name)].map(([name, calls]) => {
      const times = calls.map(([, time]) => time).sort((a, b) => a - b);
      return { name, count: times.length, middle: times[times.length >> 1]!, worst: times.at(-1)! };
    });
    for (const { name, count, middle, worst } of commands.sort((a, b) => b.worst - a.worst)) {
      lines.push(`${name} ${count}번: 보통 ${Math.round(middle)}ms, 가장 늦은 것 ${Math.round(worst)}ms`);
    }
    console.log(lines.join('\n'));
  });

  test('찍은 화면과 복사한 글자가 파일이 되고, 여러 폴더에서 모은 것을 한 번에 옮긴다', async ({ app, shoot }) => {
    app.files({ '가/하나.txt': '1', '나/둘.txt': '2', '모을 곳/': '', '복사한 것/': '' });
    await app.start({ EXPLORER_COPIED: app.path('복사한 것') });
    const { page } = app;
    const inside = () => readdirSync(app.path('모을 곳')).sort();
    await app.go(app.path('모을 곳'));
    if (WINDOWS) captureWindow();
    else app.files({ '복사한 것/그림.png': png(640, 400) });
    await page.keyboard.press('Control+v');
    await expect(app.toast()).toContainText('복사한 그림을 파일로 붙여넣었습니다');
    const [picture] = inside();
    expect(picture).toMatch(/^그림 .+\.png$/);
    await look(app, picture!);
    await expect.poll(() => shown(page).locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(300);
    await shoot('붙여넣은 화면');
    await page.keyboard.press('Escape');

    const text = '첫 줄\r\n둘째 줄 ✓';
    if (WINDOWS) powershell("Set-Clipboard -Value \"첫 줄`r`n둘째 줄 ✓\"");
    else app.files({ '복사한 것/글자.txt': text });
    await page.keyboard.press('Control+v');
    await expect(app.toast()).toContainText('복사한 글자를 파일로 붙여넣었습니다');
    const file = inside().find((name) => name.endsWith('.txt'))!;
    expect(app.read(`모을 곳/${file}`)).toBe(text);

    const shelf = page.getByRole('group', { name: '모아 둔 것' });
    for (const [i, path] of ['가/하나.txt', '나/둘.txt'].entries()) {
      const [dir, name] = path.split('/') as [string, string];
      await app.go(app.path(dir));
      await app.row(name).click();
      await page.keyboard.press('Control+b');
      await expect(shelf.locator('.shelf-open > b')).toHaveText(String(i + 1));
    }
    await app.go(app.path('모을 곳'));
    await shoot('모아 둔 것');
    await shelf.getByRole('button', { name: '여기로 옮기기' }).click();
    await expect.poll(inside).toEqual([picture, file, '하나.txt', '둘.txt'].sort());
    expect([app.has('가/하나.txt'), app.has('나/둘.txt')]).toEqual([false, false]);
    await page.keyboard.press('Control+z');
    await expect.poll(() => [app.read('가/하나.txt'), app.read('나/둘.txt')]).toEqual(['1', '2']);
  });

  test('어질러진 폴더를 보여 준 그대로 정리하고, 한 번에 되돌린다', async ({ app, shoot }) => {
    app.files({
      '받은 것/회의록 최종.docx': docx([{ heading: '회의록' }, '정한 것']), '받은 것/회의록 진짜최종.docx': docx([{ heading: '회의록' }, '다시 정한 것']),
      '받은 것/2026-11-03 카페 하루 견적서.xlsx': 3200, '받은 것/카페하루_계약서.pdf': 3300, '받은 것/카페 하루 메뉴판.hwp': 3400,
      '받은 것/IMG_20261018_142233.jpg': 3500, '받은 것/IMG_20261019_090000.jpg': 3600, '받은 것/제주도/항공권.pdf': 3700,
    });
    aged(app.path('받은 것'), 3);
    await app.start();
    const { page } = app;
    const inside = () => (readdirSync(app.path('받은 것'), { recursive: true }) as string[]).map((name) => name.replaceAll('\\', '/')).sort();
    const before = inside();
    await app.go(app.path('받은 것'));
    await page.getByRole('button', { name: '더보기' }).first().click();
    await app.pick('정리와 용량', '폴더 정리');
    await expect(page.locator('.tidy-foot button')).toBeEnabled();
    const names = () => page.locator('.tidy-names > [data-tip]').evaluateAll((all) => all.map((one) => one.getAttribute('data-tip')));
    await expect.poll(names).toContain('2026-10-18 142233.jpg');
    await expect(page.getByRole('group', { name: '정리한 뒤의 폴더' })).toBeVisible();
    await shoot('폴더를 정리한 뒤의 모습');
    expect(inside()).toEqual(before);
    await page.getByRole('button', { name: '이대로 정리하기' }).click();
    await expect(app.toast()).toContainText('폴더를 정리했습니다');
    expect(inside().filter((name) => name.includes('.'))).toEqual([
      '문서/회의록 v1.docx', '문서/회의록 v2.docx', '사진/2026-10-18 142233.jpg', '사진/2026-10-19 090000.jpg', '제주도/항공권.pdf',
      '카페 하루/2026-11-03 카페 하루 견적서.xlsx', '카페 하루/카페 하루 계약서.pdf', '카페 하루/카페 하루 메뉴판.hwp',
    ]);
    await page.keyboard.press('Control+z');
    await expect.poll(inside).toEqual(before);
  });

  // 이 시험이 만든 것만 지운다. 이름으로 걸러서 고른다.
  test('디스크에서 지울 것을 찾고, 고른 것만 지운 만큼 자리가 난다', async ({ app, shoot }) => {
    const MARK = '비우기 시험';
    const big = (WINDOWS ? 400 : 40) << 20;
    const [temp, downloads] = WINDOWS ? [join(LOCALAPPDATA, 'Temp'), join(homedir(), 'Downloads')] : [app.path('Temp'), app.path('Downloads')];
    const chrome = join(WINDOWS ? LOCALAPPDATA : app.path('Local'), 'Google/Chrome/User Data/Default');
    const [leftover, setupFile] = [join(temp, `${MARK} 남은 것`), join(downloads, `${MARK} 설치.exe`)];
    app.files({ 'Temp/': '', 'Local/': '' });
    mkdirSync(join(leftover, '안'), { recursive: true });
    mkdirSync(downloads, { recursive: true });
    writeFileSync(join(leftover, '안/조각.bin'), randomBytes(big));
    writeFileSync(setupFile, randomBytes(4 << 20));
    for (const path of [leftover, setupFile]) aged(path, 40);
    const real = WINDOWS && openChrome(join(chrome, 'Cache/Cache_Data/data_1'));
    console.log(`Chrome: ${real ? '켬' : '없음'}`);
    await app.start(WINDOWS ? undefined : { EXPLORER_DATA: app.home });
    const { page } = app;
    const disk = WINDOWS ? 'C:\\' : app.home;
    const kind = (title: string) => page.getByRole('treeitem', { name: title, exact: true });
    const over = page.locator('.clean-over');
    const free = () => Number(statfsSync(disk).bavail) * Number(statfsSync(disk).bsize);

    await app.go(disk);
    await page.getByRole('button', { name: '더보기' }).first().click();
    await app.pick('정리와 용량', '디스크 정리');
    await expect(over).toBeVisible();
    const [since, waits] = [Date.now(), [] as number[]];
    while (await over.getByRole('status').count()) {
      waits.push(await page.evaluate(() => new Promise<number>((done) => {
        const start = performance.now();
        const seen = { before: start, worst: 0 };
        const look = (now: number) => {
          [seen.worst, seen.before] = [Math.max(seen.worst, now - seen.before), now];
          if (now - start < 1000) requestAnimationFrame(look);
          else done(Math.round(seen.worst));
        };
        requestAnimationFrame(look);
      })));
      if (waits.length === 2) await shoot('디스크에서 찾는 중');
      expect(waits.length, '찾는 데 걸린 시간').toBeLessThan(170);
    }
    console.log(`${Math.round((Date.now() - since) / 1000)}초 동안 찾음. 가장 길게 멈춘 시간 ${Math.max(0, ...waits)}ms\n${(await page.locator('.list[data-mode="clean"]').innerText()).replaceAll('\n', ' ')}`);
    await shoot('디스크 정리');
    if (real) {
      await expect(kind('브라우저 캐시')).toContainText('Chrome을 닫으면 지울 수 있습니다');
      closeChrome();
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(kind('브라우저 캐시')).not.toContainText('Chrome');
    }

    // 저절로 골라 둔 것은 모두 빼고, 찾는 말로 거른 것만 고른다.
    const picked = page.locator('.clean-line[aria-level="1"]:not([aria-checked="false"])');
    for (const title of await picked.evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')!))) await kind(title).locator('[data-check]').click();
    await expect(over.locator('strong')).toHaveText('0KB');
    const find = page.locator('.toolbar').getByRole('textbox');
    await find.fill(MARK);
    await expect(kind('임시 파일')).toContainText('1개');
    await kind('임시 파일').locator('[data-check]').click();
    await expect(over.locator('strong')).toHaveText(fileSize(big));
    const before = free();
    await over.getByRole('button', { name: '비우기' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '비우기' }).click();
    await expect(app.toast()).toContainText(`${fileSize(big)}를 비웠습니다`);
    expect([existsSync(leftover), existsSync(setupFile)]).toEqual([false, true]);
    console.log(`남은 자리 ${fileSize(before)} → ${fileSize(free())}`);
    // 다른 프로그램도 디스크를 쓰므로 딱 맞지는 않는다.
    expect(free() - before).toBeGreaterThan(big * 0.7);

    await kind('다 쓴 설치 파일').locator('[data-check]').click();
    await over.getByRole('button', { name: '휴지통으로 옮기기' }).click();
    await expect(app.toast()).toContainText('내 파일 1개를 휴지통으로 옮겼습니다');
    expect(existsSync(setupFile)).toBe(false);
    await page.keyboard.press('Control+z');
    await expect.poll(() => existsSync(setupFile)).toBe(true);
    if (!real) return;

    // 진짜 Chrome에서도 캐시만 지워지고 방문 기록과 설정은 그대로다.
    const kept = readdirSync(chrome);
    await find.fill('Chrome');
    await kind('브라우저 캐시').click();
    await page.getByRole('treeitem', { name: 'Chrome', exact: true }).locator('[data-check]').click();
    await over.getByRole('button', { name: '비우기' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '비우기' }).click();
    await expect(app.toast()).toContainText('를 비웠습니다');
    const gone = kept.filter((name) => !existsSync(join(chrome, name)));
    console.log(`Chrome에서 지운 것: ${gone.join(', ')} / 남은 것: ${readdirSync(chrome).join(', ')}`);
    expect(gone.filter((name) => !/cache/i.test(name))).toEqual([]);
    expect([existsSync(join(chrome, 'Cache/Cache_Data')), existsSync(join(chrome, 'History'))]).toEqual([false, true]);
    await shoot('디스크를 비운 뒤');
  });

  test('용량을 세면 진짜 크기가 나오고, 디스크를 통째로 세는 동안에도 끊기지 않는다', async ({ app, shoot }) => {
    app.files({ '자료/영상/여행.mp4': 3 << 20, '자료/영상/안/인터뷰.mp4': 2 << 20, '자료/설명.txt': 700 << 10 });
    await app.start();
    const { page } = app;
    const strip = page.getByRole('group', { name: '용량 살펴보기' });
    const total = strip.locator('strong');
    const survey = async (dir: string) => {
      await app.go(dir);
      await page.getByRole('button', { name: '더보기' }).first().click();
      await app.pick('정리와 용량', '용량 살펴보기');
      await expect(strip).toBeVisible();
    };
    await survey(app.path('자료'));
    await expect.poll(() => app.names()).toEqual(['영상', '설명.txt']);
    await expect(total).toHaveText('5.7MB');
    await strip.getByRole('button', { name: '큰 파일' }).click();
    await expect.poll(() => app.names()).toEqual(['여행.mp4', '인터뷰.mp4']);
    if (!WINDOWS) return;

    const git = 'C:\\Program Files\\Git';
    const real = Number(powershell(`(Get-ChildItem -LiteralPath '${git}' -Recurse -Force -File | Measure-Object Length -Sum).Sum`));
    await survey(git);
    await expect(strip).not.toContainText('세는 중', { timeout: 60_000 });
    await expect(total).toHaveText(fileSize(real));

    await survey('C:\\');
    await expect(strip).toContainText('세는 중');
    const since = Date.now();
    const lines: string[] = [];
    for (let i = 0; i < 20 && (await strip.innerText()).includes('세는 중'); i++) {
      const { worst, totals } = await page.evaluate(() => new Promise<{ worst: number; totals: number }>((done) => {
        const start = performance.now();
        const seen = { before: start, worst: 0, totals: new Set<string | null>() };
        const look = (now: number) => {
          seen.worst = Math.max(seen.worst, now - seen.before);
          seen.before = now;
          seen.totals.add(document.querySelector('.survey strong')!.textContent);
          if (now - start < 3000) requestAnimationFrame(look);
          else done({ worst: seen.worst, totals: seen.totals.size });
        };
        requestAnimationFrame(look);
      }));
      lines.push(`${(await strip.innerText()).replaceAll('\n', ' ')}: 3초 동안 숫자 ${totals}가지, 가장 길게 멈춘 시간 ${Math.round(worst)}ms`);
      if (i === 1) await shoot('디스크의 용량을 세는 중');
    }
    console.log(`C 드라이브 ${Math.round((Date.now() - since) / 1000)}초\n${lines.join('\n')}`);
    await shoot('디스크의 용량');
  });

  test.describe('다른 압축 프로그램과 주고받는다', () => {
    const SEVEN = WINDOWS ? 'C:\\Program Files\\7-Zip\\7z.exe' : '7z';
    const LOCK = 'p@ss 1!';
    const spot = { position: { x: 60, y: 12 } };

    /** 압축할 것을 만들고, 다른 프로그램을 시키는 법과 푼 것을 견주는 법을 돌려준다. */
    const things = (app: App) => {
      const at = (...names: string[]) => app.path('받은 것', ...names);
      app.files({
        '받은 것/제주 여행/일정 표.txt': '첫째 날 – 동백꽃', '받은 것/제주 여행/사진/바다.png': png(320, 200, scenery(0.4)),
        '받은 것/메모.txt': '우유, 달걀', '푼 곳/': '',
      });
      aged(at('제주 여행'), 40);
      return {
        at,
        // zip에는 만든 곳의 시각을 적는다. 리눅스에서 도는 앱은 서울에 있는 것으로 친다.
        tool: (program: string, ...args: string[]) =>
          void execFileSync(program, args, { cwd: at(), stdio: 'pipe', env: { ...process.env, ...(!WINDOWS && { TZ: 'Asia/Seoul' }) } }),
        /** `first`와 든 것도 날짜도 같은지. zip은 날짜를 2초 단위로 적는다. */
        same: (dir: string, first = '제주 여행') => expect(() => {
          const files = (readdirSync(at(first), { recursive: true }) as string[]).filter((name) => statSync(at(first, name)).isFile());
          expect(files).toHaveLength(2);
          for (const [made, was] of files.map((name) => [app.path(dir, name), at(first, name)] as const)) {
            expect(readFileSync(made).equals(readFileSync(was)), made).toBe(true);
            expect(Math.abs(statSync(made).mtimeMs - statSync(was).mtimeMs), `${made}의 날짜`).toBeLessThan(2100);
          }
        }).toPass({ timeout: 10_000 }),
        choose: async (name: string, label: string) => {
          await app.row(name).click({ ...spot, button: 'right' });
          await app.pick(label);
        },
      };
    };

    test('PowerShell과 7-Zip, 원래 탐색기가 만든 zip을 푼다', async ({ app, shoot }) => {
      const { at, tool, same, choose } = things(app);
      if (WINDOWS) {
        // 인터넷에서 받은 것이라는 표시까지 붙인다. 이름을 한국어 Windows의 글자로 적은 옛날식 zip도 만든다.
        powershell(`Compress-Archive -LiteralPath '${at('제주 여행')}' -DestinationPath '${at('받음.zip')}'
          Set-Content -LiteralPath '${at('받음.zip')}' -Stream Zone.Identifier -Value "[ZoneTransfer]\`r\`nZoneId=3"
          Add-Type -AssemblyName System.IO.Compression.FileSystem
          [IO.Compression.ZipFile]::CreateFromDirectory('${at('제주 여행')}', '${at('옛날.zip')}', 'Optimal', $true, [Text.Encoding]::GetEncoding(949))`);
      } else {
        tool('python3', '-m', 'zipfile', '-c', '받음.zip', '제주 여행');
        tool('python3', '-m', 'zipfile', '-c', '옛날.zip', '제주 여행');
      }
      tool(SEVEN, 'a', '-tzip', '-mem=AES256', `-p${LOCK}`, '잠긴 것.zip', '제주 여행');
      await app.start();
      const { page } = app;
      await app.go(at());

      await choose('받음.zip', '압축 풀기');
      await expect.poll(() => app.selected()).toEqual(['제주 여행 (2)']);
      await same('받은 것/제주 여행 (2)');
      if (WINDOWS) expect(powershell(`Get-Content -LiteralPath '${at('제주 여행 (2)', '일정 표.txt')}' -Stream Zone.Identifier`)).toContain('ZoneId=3');

      await choose('옛날.zip', '압축 풀기');
      await expect.poll(() => app.selected()).toEqual(['제주 여행 (3)']);
      await same('받은 것/제주 여행 (3)');

      await choose('잠긴 것.zip', '압축 풀기');
      await expect(page.getByRole('dialog')).toContainText('비밀번호가 필요합니다');
      await shoot('잠긴 압축 파일');
      await page.keyboard.type(LOCK);
      await page.keyboard.press('Enter');
      await expect.poll(() => app.selected()).toEqual(['제주 여행 (4)']);
      await same('받은 것/제주 여행 (4)');

      // 원래 탐색기는 그 Windows의 글자로 적을 수 없는 이름을 거절하므로 영어 이름으로 만든다.
      app.files({ '받은 것/Jeju/plan.txt': '첫째 날 – 동백꽃', '받은 것/Jeju/photos/sea.png': png(320, 200, scenery(0.4)), '받은 것/memo.txt': '우유, 달걀' });
      aged(at('Jeju'), 40);
      if (!WINDOWS) tool('zip', '-qr', '탐색기.zip', 'Jeju', 'memo.txt');
      else if (!zipByExplorer([at('Jeju'), at('memo.txt')], at('탐색기.zip'))) {
        console.log('이 Windows의 탐색기가 압축하지 못해 7-Zip으로 대신 만들었습니다');
        tool(SEVEN, 'a', '-tzip', '탐색기.zip', 'Jeju', 'memo.txt');
      }
      // zip을 여는 프로그램을 따로 정하지 않았으면, 두 번 눌러 앱 안에서 안을 본다.
      await app.row('탐색기.zip').dblclick(spot);
      await expect(page.locator('.preview .crumbs h1')).toHaveText('탐색기.zip');
      await expect(shown(page)).toContainText('Jeju');
      await shoot('압축 파일의 안');
      await page.locator('.preview').getByRole('button', { name: '압축 풀기' }).click();
      await expect(app.toast()).toContainText('‘탐색기.zip’의 압축을 풀었습니다');
      await expect.poll(() => app.selected()).toEqual(['탐색기']);
      await same('받은 것/탐색기/Jeju', 'Jeju');
      expect(app.read('받은 것/탐색기/memo.txt')).toBe('우유, 달걀');
    });

    test('여기서 만든 zip을 7-Zip과 PowerShell, 원래 탐색기로 푼다', async ({ app, shoot }) => {
      const { at, tool, same, choose } = things(app);
      await app.start();
      const { page } = app;
      const dialog = page.getByRole('dialog');
      await app.go(at());

      await choose('제주 여행', '압축하기');
      await dialog.getByLabel('이름', { exact: true }).fill('잠근 여행.zip');
      await dialog.getByRole('checkbox', { name: '비밀번호 걸기' }).click();
      await dialog.getByLabel('비밀번호', { exact: true }).fill(LOCK);
      await page.keyboard.press('Enter');
      await expect(app.toast()).toContainText('‘잠근 여행.zip’으로 압축했습니다');
      tool(SEVEN, 'x', `-p${LOCK}`, `-o${app.path('푼 곳/7-Zip')}`, '잠근 여행.zip');
      await same('푼 곳/7-Zip/제주 여행');
      await page.keyboard.press('Control+z');
      await expect.poll(() => app.has('받은 것/잠근 여행.zip')).toBe(false);

      await app.row('제주 여행').click(spot);
      await app.row('메모.txt').click({ ...spot, modifiers: ['ControlOrMeta'] });
      await choose('메모.txt', '압축하기');
      await expect(dialog.getByLabel('이름', { exact: true })).toHaveValue('받은 것.zip');
      await shoot('압축하기');
      await page.keyboard.press('Enter');
      await expect(app.toast()).toContainText('‘받은 것.zip’으로 압축했습니다');
      const others = app.path('푼 곳/다른 것');
      if (WINDOWS) powershell(`Expand-Archive -LiteralPath '${at('받은 것.zip')}' -DestinationPath '${others}'`);
      else tool('unzip', '-q', '받은 것.zip', '-d', others);
      await same('푼 곳/다른 것/제주 여행');
      if (!WINDOWS) return;
      const names = ['제주 여행', '메모.txt'];
      if (unzipByExplorer(at('받은 것.zip'), app.path('푼 곳/탐색기'), names)) {
        await same('푼 곳/탐색기/제주 여행');
        expect(app.read('푼 곳/탐색기/메모.txt')).toBe('우유, 달걀');
        return;
      }
      // 여기서 만든 zip이 잘못되어 못 푼 것이면 7-Zip으로 만든 것은 풀린다.
      tool(SEVEN, 'a', '-tzip', '-mcu=on', '견줄 것.zip', ...names);
      expect(unzipByExplorer(at('견줄 것.zip'), app.path('푼 곳/견줄 것'), names)).toBe(false);
      console.log('이 Windows의 탐색기는 7-Zip으로 만든 것도 풀지 못했습니다');
    });
  });

  test('Android 프로젝트를 진짜 APK로 만들고, 보내기 좋게 묶는다', async ({ app, shoot }) => {
    // 처음에는 Gradle과 Android 도구를 인터넷에서 내려받는다.
    test.setTimeout(900_000);
    // Windows의 Android 도구는 한글이 든 경로에서 돌아가지 않아, 시험용 폴더의 바깥에 둔다.
    const dev = WINDOWS ? relative(app.home, mkdtempSync('C:\\dev-')) : 'dev';
    const dir = `${dev}/budget`;
    const write = (tree: Record<string, string>) => app.files(Object.fromEntries(Object.entries(tree).map(([name, text]) => [`${dir}/${name}`, text])));
    write({ 'settings.gradle': '' });
    if (WINDOWS) run('cmd', '/c', 'gradle', '-p', app.path(dir), 'wrapper', '--gradle-version', '8.14.3', '--no-daemon');
    else {
      write({ gradlew: PRETEND, 'gradle/wrapper/gradle-wrapper.properties': 'distributionUrl=https\\://services.gradle.org/distributions/gradle-8.14.3-bin.zip\n' });
      chmodSync(app.path(dir, 'gradlew'), 0o755);
      app.files({ '.jdks/jdk-17/bin/javac': '', '.jdks/jdk-17/release': 'JAVA_VERSION="17.0.9"\n', 'Android/Sdk/': '' });
    }
    write(BUDGET);
    await app.start();
    const { page } = app;
    const dialog = page.getByRole('dialog');
    const line = page.locator('.job[data-build]');
    const press = async (label: string) => {
      await app.go(app.path(dir));
      await page.getByRole('button', { name: '프로젝트', exact: true }).click();
      await app.menu(label).click();
    };
    /** 다 되면 골라 놓은 파일. 실패했으면 빌드 도구가 적은 것을 보여 준다. */
    const reason = dialog.locator('.reason');
    const made = async () => {
      const since = Date.now();
      await expect.poll(async () => (await app.selected()).length + (await reason.count()), { timeout: 600_000 }).toBeGreaterThan(0);
      if (await reason.count()) {
        await shoot('만들지 못했을 때');
        await dialog.getByRole('button', { name: '기록 전체 보기' }).click();
        await page.waitForTimeout(1000);
        throw new Error(`${await dialog.locator('.dialog-body').innerText()}`.slice(-6000));
      }
      const names = await app.selected();
      console.log(`${names.join(', ')} 만들기: ${Math.round((Date.now() - since) / 1000)}초`);
      return names;
    };

    /** 화면에 나와 있는 명령 창 */
    const consoles = () => powershell('Get-Process cmd, java -ErrorAction SilentlyContinue | ? MainWindowTitle | % MainWindowTitle');

    await press('APK 만들기');
    await expect(dialog.locator('.command')).toContainText('assembleDebug');
    await shoot('빌드를 묻는 창');
    const before = WINDOWS && consoles();
    await dialog.getByRole('button', { name: '빌드 실행' }).click();
    if (WINDOWS) {
      await expect(line).toContainText('시험용 APK를 만드는 중');
      await expect(line).not.toContainText('준비하는 중', { timeout: 60_000 });
      await shoot('빌드 중');
      expect(consoles(), '빌드하는 동안에는 명령 창이 뜨지 않는다').toBe(before);
    }
    expect(await made()).toEqual(['app-debug.apk']);
    await shoot('만든 APK');
    if (WINDOWS) {
      // 휴대폰이 설치할 때 하는 것처럼 서명을 확인한다.
      const { ANDROID_HOME, JAVA_HOME } = process.env;
      const tools = join(ANDROID_HOME!, 'build-tools');
      const signer = join(tools, readdirSync(tools).sort().at(-1)!, 'lib', 'apksigner.jar');
      const apk = app.path(dir, 'app/build/outputs/apk/debug/app-debug.apk');
      expect(run(join(JAVA_HOME!, 'bin', 'java.exe'), '-jar', signer, 'verify', '--print-certs', apk)).toContain('CN=Android Debug');
    }

    // 코드가 틀리면 어디가 틀렸는지 보여 준다. 같은 명령이라 다시 묻지 않는다.
    write({ [MAIN]: main('int count = "셋";') });
    await press('APK 만들기');
    await expect(dialog).toContainText('코드에 고칠 곳이 있습니다', { timeout: 300_000 });
    await expect(reason).toContainText('Main.java:4: error: incompatible types');
    await shoot('실패한 빌드');
    await page.keyboard.press('Escape');
    write({ [MAIN]: BUDGET[MAIN]! });

    await press('배포용 APK 만들기');
    await dialog.getByRole('button', { name: '빌드 실행' }).click();
    expect(await made()).toEqual(['app-release-unsigned.apk']);
    await expect(line).toContainText('서명이 없어 설치할 수 없습니다');
    await shoot('서명하지 않은 APK');

    await press('보내기용으로 묶기');
    await expect(dialog.locator('.left-out')).toContainText('build');
    await dialog.getByRole('button', { name: '묶기' }).click();
    await expect(app.toast()).toContainText('‘budget.zip’으로 묶었습니다', { timeout: 60_000 });
    // 다른 프로그램으로 읽어도 온전하다.
    const zip = app.path(dev, 'budget.zip');
    const names = WINDOWS ? run('C:\\Windows\\System32\\tar.exe', '-tf', zip) : run('python3', '-m', 'zipfile', '-l', zip);
    expect(names).toContain(`budget/${MAIN}`);
    expect(names).not.toContain('app/build/');
    expect(names).not.toContain('.apk');
  });

  test('공유 폴더에 로그인하고, 다시 켜면 묻지 않고 연다', async ({ app, shoot }) => {
    app.files({ 'shares/nas/자료/바다.jpg': 10, 'shares/nas/자료/.login': `minji ${PASSWORD}\n` });
    const folder = app.path('shares/nas/자료');
    if (WINDOWS) {
      attempt('net', 'share', '자료', '/delete', '/y');
      attempt('net', 'user', 'minji', '/delete');
      run('net', 'user', 'minji', PASSWORD, '/add');
      run('net', 'share', `자료=${folder}`, '/grant:minji,READ');
      run('icacls', folder, '/grant', 'minji:(OI)(CI)RX');
    }
    await app.start();
    const { page } = app;
    const dialog = page.getByRole('dialog');
    const field = (name: string) => page.getByLabel(name, { exact: true });
    await page.getByRole('button', { name: '주소 연결' }).click();
    await field('주소').fill(WINDOWS ? '\\\\localhost\\자료' : folder);
    await field('아이디').fill('minji');
    await field('비밀번호').fill('teullin-geot');
    await field('표시 이름').fill('집 NAS');
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('alert')).toHaveText('아이디나 비밀번호가 맞지 않습니다', { timeout: 30_000 });
    await shoot('로그인');
    await field('비밀번호').fill(PASSWORD);
    await page.keyboard.press('Enter');
    await expect(app.row('바다.jpg')).toBeVisible({ timeout: 30_000 });
    await expect(dialog).toHaveCount(0);

    await app.restart();
    await app.side('바탕화면').click();
    await app.side('집 NAS').click();
    await expect(app.row('바다.jpg')).toBeVisible({ timeout: 30_000 });
    await shoot('공유 폴더');

    // 비밀번호는 맡겨 두는 곳에만 있고, 앱의 데이터에는 어떤 모양으로도 없다.
    if (WINDOWS) expect(run('cmdkey', '/list')).toContain('MyFileExplorer:');
    const files = readdirSync(WINDOWS ? DATA : app.path('.app'), { recursive: true, withFileTypes: true }).filter((file) => file.isFile());
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const bytes = readFileSync(join(file.parentPath, file.name));
      expect(bytes.includes(PASSWORD) || bytes.includes(Buffer.from(PASSWORD, 'utf16le')), file.name).toBe(false);
    }
  });

  // 물어볼 주소는 배포할 때 넣는다.
  if (WINDOWS) test('새 버전이 있는지 GitHub에 물어본다', async ({ app }) => {
    await app.start();
    await app.page.getByRole('button', { name: '더보기' }).first().click();
    await app.menu('설정').click();
    const dialog = app.page.getByRole('dialog');
    await expect(dialog).toContainText(`버전 ${version}`);
    await dialog.getByRole('button', { name: '업데이트 확인' }).click();
    // 처음 배포할 때는 아직 배포한 버전이 없다.
    await expect(dialog).toContainText(/최신 버전입니다|배포한 버전을 찾지 못했습니다/, { timeout: 30_000 });
  });

  // 진짜 키와 바탕화면, 원래 탐색기가 있어야 한다. 앱을 지우면서 끝나므로 맨 뒤에 둔다.
  if (WINDOWS) test('기본 탐색기로 지정하면 Win+E와 바탕화면의 폴더가 이 앱에서 열리고, 끄거나 앱을 지우면 원래대로 돌아간다', async ({ app, shoot }) => {
    test.setTimeout(400_000);
    const installed = app as Installed;
    app.files({ '밖/안/깊은 곳/': '', '일/': '' });
    const shortcut = join(desktopFolder(), '바탕화면의 폴더');
    mkdirSync(join(shortcut, '바탕화면 안'), { recursive: true });
    // 실패해서 다시 하는 것이면 앞에서 하다 만 것부터 치운다.
    run(join(LOCALAPPDATA, NAME, PROGRAM), '--restore-explorer');
    closeExplorers();
    const before = folderSettings();
    const tabs = () => app.page.locator('.tab');
    const isInFront = () => expect.poll(front).toBe('my-file-explorer');
    const makeDefault = async (on: boolean) => {
      await app.page.getByRole('button', { name: '더보기' }).first().click();
      await app.menu('설정').click();
      const toggle = app.page.getByRole('checkbox', { name: '기본 탐색기로 지정' });
      await toggle.click();
      await expect(toggle).toBeChecked({ checked: on });
      await shoot(`기본 탐색기로 지정 ${on ? '켬' : '끔'}`);
      await app.page.keyboard.press('Escape');
    };

    await app.start();
    await app.go(app.path('일'));
    await makeDefault(true);
    const settings = folderSettings();
    expect(settings).not.toBe(before);

    // 켜 둔 앱이 있으면 폴더는 그 창의 새 탭으로, Win+E는 새 창으로 열린다.
    openOnDesktop('바탕화면의 폴더');
    await expect(app.row('바탕화면 안')).toBeVisible();
    await expect(tabs()).toHaveCount(2);
    await isInFront();
    await shoot('바탕화면에서 연 폴더');
    openFromProgram('C:\\');
    await expect(tabs()).toHaveCount(3);
    await expect(app.page.locator('.tab[aria-selected="true"]')).toContainText('(C:)');
    const opened = app.page.context().waitForEvent('page');
    winE();
    const second = await opened;
    await expect(second.locator('.tab')).toContainText('홈');
    await isInFront();
    await shoot('Win+E로 연 창');
    expect(explorers()).toEqual([]);
    await second.locator('[data-close]').click();

    // 원래 탐색기의 창과 다른 프로그램의 ‘열기’ 창 안에서는 폴더가 그 자리에서 열린다.
    expect(openInExplorer(app.path('밖'), '안')).toEqual([app.path('밖/안')]);
    closeExplorers();
    expect(openInDialog(app.path('밖'), '안', false)).toContain('깊은 곳');
    // 옛 모양의 창은 지금 보고 있는 폴더의 이름만 알려 준다.
    expect(openInDialog(app.path('밖'), '안', true)).toContain('안');
    await expect(tabs()).toHaveCount(3);

    // 앱을 꺼 두었으면 켜지면서 연다.
    await app.stop();
    winE();
    await installed.attach();
    await isInFront();
    await expect(tabs()).toHaveCount(3);
    await app.stop();
    openOnDesktop('바탕화면의 폴더');
    await installed.attach();
    await expect(app.row('바탕화면 안')).toBeVisible();

    // 끄면 원래 탐색기가 뜬다.
    await makeDefault(false);
    expect(folderSettings()).toBe(before);
    winE();
    await expect.poll(explorers).toHaveLength(1);
    closeExplorers();

    // 켜 둔 채로 업데이트하면 그대로이고, 앱을 지우면 원래대로 돌아간다.
    await makeDefault(true);
    await app.stop();
    run(setup(), '/S', '/UPDATE');
    expect(folderSettings()).toBe(settings);
    run(join(LOCALAPPDATA, NAME, 'uninstall.exe'), '/S');
    await expect.poll(() => existsSync(join(LOCALAPPDATA, NAME, PROGRAM)), { timeout: 60_000 }).toBe(false);
    expect(folderSettings()).toBe(before);
    winE();
    await expect.poll(explorers).toHaveLength(1);
  });
}
