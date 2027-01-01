/** 브라우저에서 Tauri를 대신함. 명령은 `__core`로 넘기고 창에 관한 것만 흉내 냄 */

import type { Page } from '@playwright/test';

export interface Core {
  invoke(window: string, cmd: string, args: Record<string, unknown>): Promise<unknown>;
  /** 이 창에 보내는 알림을 받음 */
  listen(window: string, handle: (event: string, payload: unknown) => void): void;
  /** `preview` 주소로 그림이나 영상을 요청했을 때. `path`는 주소에 적힌 그대로 */
  file(path: string, range: string | null): Promise<Reply>;
}

/** 글자가 아닌 답. 화면에는 `ArrayBuffer`로 감 */
export class Raw {
  constructor(readonly base64: string) {}
}

export interface Reply {
  status: number;
  headers: Record<string, string | null>;
  body: Buffer;
}

export function install(label: string) {
  type Handler = (value: unknown) => void;
  const callbacks = new Map<number, Handler>();
  const listeners = new Map<string, Set<number>>();
  const calls: { cmd: string; args: unknown }[] = [];
  let next = 1;
  // 리눅스는 오른쪽 버튼을 누를 때 메뉴를 띄우지만 Windows는 뗄 때 띄움
  if (!navigator.userAgent.includes('Windows')) {
    let held = false;
    window.addEventListener('contextmenu', (event) => {
      if (!held || !event.isTrusted) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    window.addEventListener('pointerdown', (event) => void (held = event.button === 2), true);
    window.addEventListener('pointerup', (event) => {
      if (!held || event.button !== 2) return;
      held = false;
      const { clientX, clientY, shiftKey, ctrlKey } = event;
      setTimeout(() => document.elementFromPoint(clientX, clientY)?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX, clientY, shiftKey, ctrlKey }),
      ));
    }, true);
  }
  const own: Record<string, (args: Record<string, unknown>) => unknown> = {
    'plugin:event|listen': ({ event, handler }) => {
      const name = event as string;
      listeners.set(name, (listeners.get(name) ?? new Set()).add(handler as number));
      return handler;
    },
    'plugin:event|unlisten': ({ event, eventId }) => void listeners.get(event as string)?.delete(eventId as number),
    'plugin:window|scale_factor': () => 1,
    'plugin:window|is_maximized': () => false,
    'plugin:window|is_fullscreen': () => false,
  };
  Object.assign(window, {
    __calls: calls,
    __emit: (event: string, payload: unknown) => {
      for (const id of listeners.get(event) ?? []) callbacks.get(id)?.({ event, id, payload });
    },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: (event: string, id: number) => listeners.get(event)?.delete(id) },
    __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label } },
      convertFileSrc: (path: string, protocol: string) => `http://${protocol}.localhost/${encodeURIComponent(path)}`,
      transformCallback: (handler: Handler) => {
        callbacks.set(next, handler);
        return next++;
      },
      unregisterCallback: (id: number) => callbacks.delete(id),
      invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
        calls.push({ cmd, args });
        if (cmd in own) return own[cmd]!(args);
        if (cmd.startsWith('plugin:')) return null;
        const answer = await (window as unknown as { __core: (cmd: string, args: unknown) => Promise<{ ok?: unknown; raw?: string; error?: unknown }> }).__core(cmd, args);
        if ('error' in answer) throw answer.error;
        if (answer.raw === undefined) return answer.ok;
        const letters = atob(answer.raw);
        const bytes = new Uint8Array(letters.length);
        for (let i = 0; i < bytes.length; i++) bytes[i] = letters.charCodeAt(i);
        return bytes.buffer;
      },
    },
  });
}

/** 움직임이 모두 끝날 때까지 기다림. 움직이는 중에는 자리를 잴 수 없음 */
export const settled = (page: Page) => page.evaluate(() => Promise.all(document.getAnimations()
  .filter((animation) => animation.effect!.getComputedTiming().endTime !== Infinity)
  .map((animation) => animation.finished.catch(() => {}))).then(() => {}));

/** 창의 크기를 바꾸고, 그에 맞춰 다 놓일 때까지 기다림 */
export async function resize(page: Page, width: number, height = 800) {
  await page.setViewportSize({ width, height });
  // 시계를 멈추면 requestAnimationFrame이 장면과 따로 돌아, 움직임이 끝나는 것으로 확인
  await page.evaluate(() => document.body.animate([], 60).finished.then(() => {}));
  await settled(page);
}

export async function connect(page: Page, core: Core, label = 'w1') {
  await page.exposeFunction('__core', (cmd: string, args: Record<string, unknown>) =>
    core.invoke(label, cmd, args).then((ok) => (ok instanceof Raw ? { raw: ok.base64 } : { ok: ok ?? null }), (error) => ({ error })));
  await page.route('http://preview.localhost/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    const { status, headers, body } = await core.file(pathname, route.request().headers().range ?? null);
    const given = Object.entries(headers).filter((head): head is [string, string] => head[1] !== null);
    await route.fulfill({ status, headers: Object.fromEntries(given), body }).catch(() => {});
  });
  await page.addInitScript(install, label);
  core.listen(label, (event, payload) => {
    if (page.isClosed()) return;
    void page.evaluate(([name, value]) => (window as unknown as { __emit?: (e: string, p: unknown) => void }).__emit?.(name as string, value), [event, payload] as const).catch(() => {});
  });
}
