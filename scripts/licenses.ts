/** 앱에 함께 들어가는 다른 사람의 프로그램과 글꼴, 그리고 그 사용 조건. 빌드할 때 모아 `/licenses.txt`에 둔다. */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const ROOT = join(import.meta.dirname, '..');
const FILE = 'licenses.txt';
/** 앱의 설정에서 이것으로 나누어 보여 준다. */
const RULE = `\n${'─'.repeat(40)}\n`;

interface Part {
  name: string;
  version: string;
  /** SPDX로 적은 조건의 이름 */
  license: string | null;
  home: string | null;
  folder: string;
}

/** 화면에 들어가는 것. 시험과 빌드에만 쓰는 것은 앱에 들어가지 않는다. */
function fromNpm(): Part[] {
  interface Lock {
    packages: Record<string, { dev?: true; devOptional?: true; optional?: true }>;
  }
  interface Package {
    name: string;
    version: string;
    license?: string;
    repository?: string | { url: string };
  }
  const { packages } = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as Lock;
  return Object.entries(packages).filter(([path, { dev, devOptional, optional }]) => path && !dev && !devOptional && !optional).map(([path]) => {
    const folder = join(ROOT, path);
    const { name, version, license, repository } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as Package;
    const url = typeof repository === 'object' ? repository.url : repository;
    return { name, version, license: license ?? null, home: url?.replace(/^git\+|\.git$/g, '') ?? null, folder };
  });
}

/** 핵심과 Tauri에 들어가는 것 */
function fromCargo(): Part[] {
  interface Meta {
    packages: { id: string; name: string; version: string; license: string | null; repository: string | null; manifest_path: string; source: string | null }[];
    resolve: { nodes: { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] }[] };
  }
  const { packages, resolve } = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', 'x86_64-pc-windows-msvc'], {
    cwd: join(ROOT, 'src-tauri'), encoding: 'utf8', maxBuffer: 2 ** 26, stdio: ['ignore', 'pipe', 'inherit'],
  })) as Meta;
  const links = new Map(resolve.nodes.map(({ id, deps }) => [id, deps]));
  const used = new Set(packages.filter(({ name }) => name === 'my-file-explorer').map(({ id }) => id));
  for (const id of used) for (const { pkg, dep_kinds } of links.get(id)!) if (dep_kinds.some(({ kind }) => kind === null)) used.add(pkg);
  return packages.filter(({ id, source }) => source && used.has(id)).map(({ name, version, license, repository, manifest_path }) => ({
    name, version, license, home: repository, folder: join(manifest_path, '..'),
  }));
}

const filesIn = (folder: string) => (existsSync(folder) ? readdirSync(folder, { recursive: true, withFileTypes: true }) : [])
  .filter((file) => file.isFile()).map((file) => join(file.parentPath, file.name)).sort();

/** 조건을 적은 파일. 여러 조건 가운데 고를 수 있으면 짧은 MIT만 싣는다. */
function papersOf({ folder, license }: Part): string[] {
  const own = ['', 'dist'].flatMap((inside) => (existsSync(join(folder, inside)) ? readdirSync(join(folder, inside)) : [])
    .filter((name) => /^(licen[sc]e|copying|copyright|notice|unlicense|third.?party)/i.test(name)).map((name) => join(folder, inside, name)))
    .filter((path) => statSync(path).isFile());
  const mit = !/\bAND\b/.test(license ?? '') && own.find((path) => /mit/i.test(path.slice(folder.length)));
  // 한글 엔진은 품고 있는 것들의 조건을 이 폴더에 모아 둔다.
  return [...(mit ? [mit] : own), ...filesIn(join(folder, 'notices')).filter((path) => !path.endsWith('.pdf'))];
}

/** 글이 같은 것끼리 모아 한 번만 적는다. */
function collect(): string {
  const groups = new Map<string, { text: string; names: string[] }>();
  const add = (name: string, text: string) => {
    const key = text.replace(/\s+/g, ' ') || name;
    const group = groups.get(key);
    if (group) group.names.push(name);
    else groups.set(key, { text, names: [name] });
  };
  for (const part of [...fromNpm(), ...fromCargo()].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const { name, version, license, home, folder } = part;
    const papers = papersOf(part);
    if (!papers.length) add([`${name} ${version}`, license, home].filter(Boolean).join(' · '), '');
    for (const path of papers) {
      const inner = /[\\/]notices[\\/](.+)$/.exec(path.slice(folder.length))?.[1]?.replaceAll('\\', '/');
      add([`${name} ${version}`, inner ?? license, inner ? null : home].filter(Boolean).join(' · '), readFileSync(path, 'utf8').replaceAll('\r\n', '\n').trim());
    }
  }
  return [...groups.values()].map(({ names, text }) => `${names.join('\n')}${text && `\n\n${text}`}\n`).join(RULE);
}

export function licenses(): Plugin {
  return {
    name: 'licenses',
    configureServer: ({ middlewares }) => {
      middlewares.use(`/${FILE}`, (_, response) => void response.setHeader('content-type', 'text/plain; charset=utf-8').end(collect()));
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: FILE, source: collect() });
    },
  };
}
