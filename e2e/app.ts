/** 시험마다 빈 집 폴더와 새 설정으로 앱을 띄운다. 파일은 진짜로 만들고 옮긴다. */

import { expect, test as base, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { item, pick } from './menus';
import { connect, Raw, settled, type Core, type Reply } from './shim';

/** 속도를 잴 때는 `E2E_BUILD=release`로 배포용 빌드를 쓴다. */
const HOST = join(import.meta.dirname, '../src-tauri/target', process.env.E2E_BUILD ?? 'debug', 'examples/e2e');

type Listener = (event: string, payload: unknown) => void;

/** 창만 가짜인 진짜 핵심 */
class Host implements Core {
  private readonly process: ChildProcessWithoutNullStreams;
  private readonly waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: unknown) => void }>();
  private readonly listeners = new Map<string, Listener[]>();
  private next = 1;
  readonly windows: string[] = [];
  errors = '';
  /** 마지막에 주고받은 것. 시험이 실패했을 때 무슨 일이 있었는지 보려고 적어 둔다. */
  readonly talk: string[] = [];

  constructor(home: string, env: Record<string, string>) {
    this.process = spawn(HOST, [join(home, '.app')], {
      env: {
        ...process.env, HOME: home, XDG_DATA_HOME: join(home, '.local/share'), EXPLORER_SHARES: join(home, 'shares'),
        RUST_BACKTRACE: '1', TZ: 'Asia/Seoul', ...env,
      },
    });
    this.process.stderr.on('data', (text) => void (this.errors += text));
    createInterface({ input: this.process.stdout }).on('line', (line) => {
      // 끝내라고 한 다음에 오는 말은 적다가 만 것일 수 있다.
      if (this.process.stdin.writableEnded) return;
      this.note(`← ${line}`);
      const said = JSON.parse(line) as {
        id?: number; ok?: unknown; error?: unknown; raw?: string; status?: number; headers?: Reply['headers'];
        opened?: string; window?: string; event?: string; payload?: unknown;
      };
      if (said.opened) this.windows.push(said.opened);
      else if (said.id !== undefined) {
        const waiting = this.waiting.get(said.id)!;
        this.waiting.delete(said.id);
        if ('error' in said) waiting.reject(said.error);
        else if (said.status) waiting.resolve({ status: said.status, headers: said.headers!, body: Buffer.from(said.raw!, 'base64') } satisfies Reply);
        else waiting.resolve(said.raw === undefined ? said.ok : new Raw(said.raw));
      } else for (const listener of this.listeners.get(said.window!) ?? []) listener(said.event!, said.payload);
    });
  }

  private ask(what: object): Promise<unknown> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      const line = JSON.stringify({ id, ...what });
      this.note(`→ ${line}`);
      this.process.stdin.write(`${line}\n`);
    });
  }

  private note(line: string) {
    this.talk.push(`${(performance.now() / 1000).toFixed(3)} ${line.slice(0, 600)}`);
    if (this.talk.length > 400) this.talk.shift();
  }

  invoke = (window: string, cmd: string, args: Record<string, unknown> = {}) => this.ask({ window, cmd, args });
  file = (path: string, range: string | null) => this.ask({ file: path, range }) as Promise<Reply>;
  runAgain = (folder: string) => this.ask({ again: folder });

  listen(window: string, handle: Listener) {
    this.listeners.set(window, [...(this.listeners.get(window) ?? []), handle]);
  }

  async opened(count: number): Promise<string> {
    for (let i = 0; i < 400 && this.windows.length < count; i++) await new Promise((done) => setTimeout(done, 10));
    if (this.windows.length < count) throw new Error(`창이 열리지 않았습니다\n${this.errors}`);
    return this.windows[count - 1]!;
  }

  /** 앱이 끝날 때까지 기다린다. */
  over(): Promise<void> {
    return this.process.exitCode === null ? new Promise((done) => void this.process.once('exit', () => done())) : Promise.resolve();
  }

  stop(): Promise<void> {
    this.process.stdin.end();
    return this.over();
  }
}

export class App {
  page!: Page;
  problems: string[] = [];
  private host!: Host;

  constructor(private readonly context: BrowserContext, readonly home: string) {}

  path = (...parts: string[]) => join(this.home, ...parts);

  /** `{ '문서/가.txt': '내용', '빈 폴더/': '' }`처럼 한꺼번에 만든다. 수를 적으면 그만큼의 빈 파일이다. */
  files(tree: Record<string, string | number | Uint8Array>) {
    for (const [name, content] of Object.entries(tree)) {
      const path = this.path(name);
      if (name.endsWith('/')) mkdirSync(path, { recursive: true });
      else {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, typeof content === 'number' ? Buffer.alloc(content) : content);
      }
    }
  }

  has = (name: string) => existsSync(this.path(name));
  /** 없으면 null. 바꾸는 동안에는 옛 파일이 휴지통으로 가고 새 파일이 들어온다. */
  read = (name: string) => (this.has(name) ? readFileSync(this.path(name), 'utf8') : null);

  /** `env`는 앱에 넘기는 환경 변수 */
  async start(env: Record<string, string> = {}) {
    this.host = new Host(this.home, env);
    this.page = await this.open(1);
  }

  /** 화면과 핵심이 주고받은 말과, 핵심이 남긴 오류 */
  log = () => `${this.host?.talk.join('\n')}\n\n${this.host?.errors}`;

  /** 앱이 스스로 끝날 때까지 기다린다. */
  over = () => this.host.over();

  /** 앱을 끄고 다시 켠다. */
  async restart(env: Record<string, string> = {}) {
    await this.page.waitForTimeout(700);
    await this.stop();
    await this.start(env);
  }

  async stop() {
    for (const page of this.context.pages()) await page.close();
    await this.host.stop();
  }

  /** `count`번째로 열린 창 */
  async open(count: number): Promise<Page> {
    const label = await this.host.opened(count);
    const page = await this.context.newPage();
    page.on('pageerror', (error) => this.problems.push(String(error.stack ?? error)));
    page.on('console', (message) => message.type() === 'error' && !this.isGone(message.location().url) && this.problems.push(message.text()));
    await connect(page, this.host, label);
    await page.goto('/');
    await page.waitForSelector('.shell');
    return page;
  }

  /** 미리보기를 읽으려는 사이에 이름이 바뀌거나 지워진 파일. 읽지 못하는 것이 맞고, 화면에는 아이콘이 나온다. */
  private isGone(url: string) {
    const { hostname, pathname } = new URL(url || 'about:blank');
    return hostname === 'preview.localhost' && !existsSync(decodeURIComponent(pathname.slice(1)));
  }

  invoke = (cmd: string, args: Record<string, unknown> = {}, window = 'w1') => this.host.invoke(window, cmd, args);

  /** 바탕화면이나 다른 프로그램에서 폴더를 연 것처럼, 켜 둔 앱을 다시 실행한다. 폴더를 적지 않으면 Win+E를 누른 것과 같다. */
  runAgain = (folder = '') => this.host.runAgain(folder);

  /** 핵심이 이 종류의 소식을 다음에 알릴 때 그 내용 */
  next = <T>(type: string, window = 'w1') => new Promise<T>((done) => this.host.listen(window, (_, payload) => {
    const said = payload as { type?: string; data: T } | null;
    if (said?.type === type) done(said.data);
  }));

  /** 경로를 직접 입력해 연다. */
  async go(path: string, page = this.page) {
    await page.keyboard.press('Control+l');
    const input = page.getByLabel('경로 입력');
    await input.fill(path);
    await input.press('Enter');
    await input.waitFor({ state: 'detached' });
  }

  /** 목록이 나온 다음에 모두 고른다. */
  async all(page = this.page) {
    await page.locator('.row').first().waitFor();
    await page.keyboard.press('Control+a');
  }

  row = (name: string, page = this.page): Locator => page.locator('.row').filter({ has: page.locator(`[data-tip="${name}"]`) });
  names = (page = this.page) => page.locator('.row').evaluateAll((rows) => rows.map((row) => row.querySelector('[data-tip]')?.getAttribute('data-tip')));
  selected = (page = this.page) => page.locator('.row[aria-selected="true"]').evaluateAll((rows) => rows.map((row) => row.querySelector('[data-tip]')?.getAttribute('data-tip')));
  /** 사이드바에서 갈 수 있는 곳 */
  sides = (page = this.page) => page.locator('.side-item:not([data-jump]) .cut').allTextContents();
  menu = (label: string, page = this.page) => item(page, label);
  /** 메뉴에서 고른다. 하위 메뉴에 든 것이면 그 하위 메뉴의 이름부터 차례로 적는다. */
  pick = (...labels: string[]) => pick(this.page, ...labels);
  side = (name: string, page = this.page) => page.locator('.side-item').filter({ hasText: name }).first();
  toast = (page = this.page) => page.locator('.toast');

  settled = (page = this.page) => settled(page);

  /** 끌어 놓기. 놓기 전에 `before`를 부른다. */
  async drag(from: Locator, to: Locator | { x: number; y: number }, options: { keys?: string[]; button?: 'left' | 'right'; hold?: number; before?: () => Promise<void> } = {}) {
    const { page } = this;
    // 움직이는 중이면 멈출 때까지 기다린다.
    await from.hover({ position: { x: 24, y: 10 } });
    await settled(page);
    const start = (await from.boundingBox())!;
    const box = 'x' in to ? { ...to, width: 0, height: 0 } : (await to.boundingBox())!;
    await page.mouse.move(start.x + 24, start.y + start.height / 2);
    await page.mouse.down({ button: options.button });
    await page.mouse.move(start.x + 40, start.y + start.height / 2 + 4, { steps: 3 });
    for (const key of options.keys ?? []) await page.keyboard.down(key);
    await page.mouse.move(box.x + Math.min(box.width / 2, 60), box.y + box.height / 2, { steps: 6 });
    if (options.hold) await page.waitForTimeout(options.hold);
    await options.before?.();
    await page.mouse.up({ button: options.button });
    for (const key of options.keys ?? []) await page.keyboard.up(key);
  }
}

/** 크게 미리 보는 것. 사라지는 중인 앞의 것은 빼고 본다. */
export const shown = (page: Page) => page.locator('.preview .stage-view').first().locator('> .take[data-on]:not([data-wait])');

/** 목록에서 골라 스페이스바로 크게 연다. 다 열릴 때까지 기다린다. */
export async function look(app: App, name: string) {
  await app.row(name).click();
  await app.page.keyboard.press('Space');
  await expect(app.page.locator('.preview .crumbs h1')).toHaveText(name);
  // 문서를 그리는 엔진은 처음 켤 때 오래 걸리고, 여럿이 한꺼번에 켜면 더 걸린다.
  await expect(shown(app.page)).toBeVisible({ timeout: 15_000 });
}

/** 보기 버튼을 누르고 네 갈래 가운데 하나를 고른다. */
export async function showAs(page: Page, kind: '목록' | '트리' | '단' | '아이콘') {
  await page.getByRole('button', { name: '보기 설정' }).click();
  const sheet = page.getByRole('dialog', { name: '보기 설정' });
  await sheet.getByRole('button', { name: kind, exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
}

/** 찾는 칸을 열고 글자를 친다. 앞에 친 것은 지운다. */
export async function search(page: Page, text: string) {
  await page.keyboard.press('Control+f');
  await page.keyboard.press('Control+a');
  await page.keyboard.type(text);
}

/** 찾은 것이 몇 개 가운데 몇 번째인지 적은 글 */
export const found = (page: Page) => page.locator('.found small');

/** 고른 것을 복사하고, 복사된 글을 돌려준다. */
export async function copied(page: Page, keys = ['Control+c']) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => navigator.clipboard.writeText(''));
  for (const key of keys) await page.keyboard.press(key);
  const read = () => page.evaluate(() => navigator.clipboard.readText());
  await expect.poll(read).not.toBe('');
  return read();
}

export const test = base.extend<{ app: App }>({
  app: async ({ context }, use, info) => {
    const home = mkdtempSync('/tmp/explorer-');
    const app = new App(context, home);
    app.files({ 'Desktop/': '', 'Documents/': '', 'Downloads/': '' });
    await use(app);
    if (info.status !== info.expectedStatus) {
      writeFileSync(info.outputPath('talk.txt'), app.log());
      if (process.env.CI) console.log(app.log().slice(-8000));
    }
    await app.stop().catch(() => {});
    rmSync(home, { recursive: true, force: true });
    if (app.problems.length && info.status === 'passed') throw new Error(`화면에서 오류가 났습니다\n${app.problems.join('\n')}`);
  },
});

export { expect } from '@playwright/test';
