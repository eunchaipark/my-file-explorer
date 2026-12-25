import react from '@vitejs/plugin-react';
import { createReadStream, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { licenses } from './scripts/licenses.ts';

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

/** 엑셀 파일에 번호로만 적힌 서식은 나라마다 뜻이 다르다. 한국어 엑셀이 보여 주는 대로 적는다. */
const NUMBERS: Record<number, string> = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00',
  5: '"₩"#,##0;-"₩"#,##0', 6: '"₩"#,##0;[Red]-"₩"#,##0', 7: '"₩"#,##0.00;-"₩"#,##0.00', 8: '"₩"#,##0.00;[Red]-"₩"#,##0.00',
  9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  37: '#,##0;-#,##0', 38: '#,##0;[Red]-#,##0', 39: '#,##0.00;-#,##0.00', 40: '#,##0.00;[Red]-#,##0.00',
  41: '_-* #,##0_-;-* #,##0_-;_-* "-"_-;_-@_-', 42: '_-"₩"* #,##0_-;-"₩"* #,##0_-;_-"₩"* "-"_-;_-@_-',
  43: '_-* #,##0.00_-;-* #,##0.00_-;_-* "-"??_-;_-@_-', 44: '_-"₩"* #,##0.00_-;-"₩"* #,##0.00_-;_-"₩"* "-"??_-;_-@_-', 48: '##0.0E+0',
};
const DATES: Record<number, string> = {
  15: 'dd-mmm-yy', 16: 'dd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss',
  27: 'yyyy"年" mm"月" dd"日"', 28: 'mm-dd', 29: 'mm-dd', 30: 'mm-dd-yy', 31: 'yyyy"년" mm"월" dd"일"',
  32: 'h"시" mm"분"', 33: 'h"시" mm"분" ss"초"', 34: 'yyyy-mm-dd', 35: 'yyyy-mm-dd', 36: 'yyyy"年" mm"月" dd"日"',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0',
  50: 'yyyy"年" mm"月" dd"日"', 51: 'mm-dd', 52: 'yyyy-mm-dd', 53: 'yyyy-mm-dd', 54: 'mm-dd', 55: 'yyyy-mm-dd', 56: 'mm-dd',
  57: 'yyyy"年" mm"月" dd"日"', 58: 'mm-dd',
};

const listed = (words: string[]) => words.map((word) => JSON.stringify(word)).join();
const DAYS = [...'일월화수목금토'];

/** 엑셀 엔진이 다른 나라의 것으로만 아는 서식과, 그 자리에 넣을 것 */
const KOREAN: [RegExp, string][] = [
  // 요일을 적는 aaa와 aaaa
  [/(["`])日\1,\1月\1,\1火\1,\1水\1,\1木\1,\1金\1,\1土\1/g, listed(DAYS)],
  [/(["`])日曜日\1,.{0,60}?\1土曜日\1/g, listed(DAYS.map((day) => `${day}요일`))],
  // 한국어라고 적어 둔 시각의 AM/PM
  [
    /(\w+)(\.slice\(\w+\)\.toUpperCase\(\);if\((?:(?!AM\/PM).){0,300}(["`])AM\/PM\3\)\?\(\w+\+=)(\w+<12)\?\3AM\3:\3PM\3/g,
    '$1$2/\\[\\$-(?:[0-9a-f]*412|ko)/i.test($1)?$4?"오전":"오후":$4?"AM":"PM"',
  ],
  // h"시" mm"분"의 mm. 엔진은 사이에 글자가 있으면 분이 아니라 달로 읽는다.
  [/(\w+<\w+\.length&&\w+\+\+),\w+=!1(?=\}else if\(\w+===(["`])\[\2\))/g, '$1'],
  [/,(\w+)!==(["`]):\2(?:&&\1!==\2[^]\2){4}&&\(\w+=!1\)/g, ''],
  [/\/\^:s\/i/g, String.raw`/^(?:"[^"]*"|\\.|[^a-z"\\])*s/i`],
  // 컴퓨터에 정해 둔 모양을 따르는 ‘자세한 날짜’와 ‘시간’
  [/\[\w+,(["`])en-US\1\](?=,\w+===\1longDate\1)/g, '["ko-KR"]'],
  [/\{1:["`]0["`],2:["`]0\.00["`],[^}]*\}/g, JSON.stringify(NUMBERS)],
  [/\{15:(["`])d-mmm-yy\1,[^}]*\}/g, JSON.stringify(DATES)],
];

/** 엑셀의 날짜, 요일, 시각을 한국어 엑셀과 같게 보여 준다. 엔진을 올려 고칠 곳이 달라졌으면 빌드를 멈춘다. */
function koreanSheets(): Plugin {
  const left = new Set(KOREAN.flatMap((_, i) => [`화면 ${i}`, `작업자 ${i}`]));
  const korean = (code: string, where: string) => KOREAN.reduce((before, [from, to], i) => {
    const after = before.replace(from, to);
    if (after !== before) left.delete(`${where} ${i}`);
    return after;
  }, code);
  return {
    name: 'korean-sheets',
    transform: {
      filter: { id: /@silurus\/ooxml\/dist\/.*js$/ },
      handler: (code) => ({ code: korean(code, '화면'), map: null }),
    },
    generateBundle(_, files) {
      for (const file of Object.values(files)) {
        if (file.type === 'asset' && /render-worker-.*\.js$/.test(file.fileName)) file.source = korean(String(file.source), '작업자');
      }
      if (left.size) this.error(`엑셀 엔진에서 서식을 고칠 곳을 찾지 못했습니다: ${[...left].join(', ')}`);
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
  plugins: [react(), pdfFiles(), koreanSheets(), licenses(), samePolicy(), readyAhead()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: { target: 'chrome120', chunkSizeWarningLimit: 1500 },
  // 폴더 수백 개를 지어 정리해 보는 시험은 느린 컴퓨터에서 5초를 넘기도 한다.
  test: { include: ['src/**/*.test.ts'], testTimeout: 60_000 },
});
