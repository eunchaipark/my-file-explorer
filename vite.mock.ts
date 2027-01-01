import base from './vite.config';
import { defineConfig, mergeConfig } from 'vite';
import { HOME, SITE, PICTURES, sample, entriesOf } from './e2e/sample';
import { install, Raw } from './e2e/shim';

// 전용 개발 서버. 실제 Tauri 명령이나 사용자 파일에는 접근하지 않는다.
const pane = (path: string) => ({ visits: [{ place: { kind: 'folder', path }, order: null, scroll: 0, selected: [], cursor: null }], at: 0 });
const tab = (...paths: string[]) => ({ panes: paths.map(pane), focus: 0, pinned: false });
const docs = `${HOME}\\Documents`;
const mock = sample({
  tabs: {
    active: 0, rightStart: 2, selected: [0, 2],
    tabs: [tab(`${HOME}\\Downloads`), tab(SITE), tab(docs), tab(PICTURES)],
  },
}, {
  list_dir: ({ path }: { path: string }) => {
    const files = entriesOf(path) ?? [];
    if (path !== docs) return files;
    const names = ['프로젝트', '고객 설문 결과.xlsx', '분기 보고서.pptx', '회의 메모.txt', '제주 일정.hwp', '연말 정산.xlsx', '계약서 초안.docx', '회의록.docx'];
    return files.slice(0, names.length).map((file, i) => ({ ...file, name: names[i], path: docs + '\\\\' + names[i] }));
  },
});
export default mergeConfig(base, defineConfig({
  plugins: [{
    name: 'sample-explorer', apply: 'serve',
    transformIndexHtml: () => [{ tag: 'script', injectTo: 'head-prepend', children: `
      (${install.toString()})('w1');
      window.__core = (cmd, args) => fetch('/mock-core', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({cmd,args}) }).then(r => r.json());
    ` }],
    configureServer(server) {
      server.middlewares.use('/mock-core', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        try {
          let body = '';
          for await (const chunk of req) body += chunk;
          const { cmd, args } = JSON.parse(body);
          const ok = await mock.invoke('w1', cmd, args);
          res.end(JSON.stringify(ok instanceof Raw ? { raw: ok.base64 } : { ok }));
        } catch (error) { res.end(JSON.stringify({ error })); }
      });
    },
  }],
}));
