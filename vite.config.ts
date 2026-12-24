import react from '@vitejs/plugin-react';
import { createReadStream, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/** PDF.js가 옛 한글 글꼴이나 특별한 그림을 풀 때 읽는 파일. 그대로 `/pdf/` 아래에 둔다. */
function pdfFiles(): Plugin {
  const from = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const files = ['cmaps', 'standard_fonts', 'wasm', 'iccs'].flatMap((folder) =>
    readdirSync(join(from, folder)).filter((name) => !name.startsWith('quickjs')).map((name) => `${folder}/${name}`));
  return {
    name: 'pdf-files',
    configureServer: ({ middlewares }) => {
      middlewares.use('/pdf', (request, response, next) => {
        const name = request.url!.slice(1).split('?')[0]!;
        if (!files.includes(name)) return next();
        if (name.endsWith('.js')) response.setHeader('content-type', 'text/javascript');
        createReadStream(join(from, name)).pipe(response);
      });
    },
    generateBundle() {
      for (const name of files) this.emitFile({ type: 'asset', fileName: `pdf/${name}`, source: readFileSync(join(from, name)) });
    },
  };
}

/** 화면 시험도 진짜 앱과 같은 규칙 아래에서 돌린다. Tauri처럼 화면(html)에만 붙인다. */
function samePolicy(): Plugin {
  const { app } = JSON.parse(readFileSync(join(import.meta.dirname, 'src-tauri/tauri.conf.json'), 'utf8')) as { app: { security: { csp: string } } };
  return {
    name: 'same-policy',
    configurePreviewServer: ({ middlewares }) => {
      middlewares.use((request, response, next) => {
        if (/^\/(\?|$|index\.html)/.test(request.url!)) response.setHeader('content-security-policy', app.security.csp);
        next();
      });
    },
  };
}

/** 화면의 코드를 처음 쓰는 순간이 아니라 켤 때 뒤에서 모두 준비해 두게 한다. 그러지 않으면 무엇이든 처음 누를 때 한 번씩 멈칫한다. */
function readyAhead(): Plugin {
  return {
    name: 'ready-ahead',
    enforce: 'post',
    generateBundle(_, files) {
      for (const file of Object.values(files)) {
        if (file.type === 'chunk' && file.isEntry) file.code = `//# allFunctionsCalledOnLoad\n${file.code}`;
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfFiles(), samePolicy(), readyAhead()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: { target: 'chrome120', chunkSizeWarningLimit: 1500 },
  test: { include: ['src/**/*.test.ts'] },
});
