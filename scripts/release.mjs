/**
 * 새 버전을 GitHub Releases에 배포한다. `.github/workflows/release.yml`이 부른다.
 *
 *   node scripts/release.mjs plan      배포하지 않은 버전인지 보고, 앱이 새 버전을 물어볼 주소를 정한다
 *   node scripts/release.mjs publish   설치 파일에 서명해서 올린다
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const tag = `v${version}`;
const repo = process.env.GITHUB_REPOSITORY;
const site = `${process.env.GITHUB_SERVER_URL}/${repo}`;
/** 이름이 늘 같아서 README의 받기 링크가 바뀌지 않는다. GitHub는 한글 이름을 받아 주지 않는다. */
const SETUP = 'my-file-explorer-setup.exe';

function stop(message) {
  console.log(`::error::${message}`);
  process.exit(1);
}

/** CHANGELOG.md에서 이 버전에 적은 것만 */
function notes() {
  const [, section = ''] = readFileSync('CHANGELOG.md', 'utf8').replaceAll('\r', '').split(`\n## ${version}\n`);
  return section.split('\n## ')[0].trim();
}

async function plan() {
  const view = (...which) => spawnSync('gh', ['release', 'view', ...which, '--repo', repo], { encoding: 'utf8' });
  const found = view(tag);
  if (found.status === 0) return console.log(`::notice::${version}은 이미 배포한 버전이라 시험만 했습니다. 새로 배포하려면 package.json의 버전을 올리세요.`);
  if (!/not found/i.test(found.stderr)) stop(`배포한 버전을 확인하지 못했습니다. ${found.stderr}`);
  if (!notes()) console.log(`::warning::CHANGELOG.md에 ${version}에서 바뀐 점이 없습니다.`);
  const endpoints = [`${site}/releases/latest/download/latest.json`];
  writeFileSync('src-tauri/release.conf.json', JSON.stringify({ plugins: { updater: { endpoints } } }));
  // 지금 배포되어 있는 버전을 앱처럼 로그인하지 않고 받아 둔다. 새 버전을 배포한 다음, 여기에서 업데이트 버튼을 눌러 본다.
  const previous = await fetch(`${site}/releases/latest/download/${SETUP}`);
  if (previous.ok) {
    mkdirSync('release/previous', { recursive: true });
    writeFileSync(join('release/previous', SETUP), Buffer.from(await previous.arrayBuffer()));
  } else if (view().status === 0) {
    console.log('::warning::저장소가 비공개라 앱의 업데이트 버튼이 새 버전을 받지 못합니다. 업데이트해 보는 시험도 건너뜁니다.');
  }
  appendFileSync(process.env.GITHUB_OUTPUT, `release=true\nprevious=${previous.ok}\n`);
}

function publish() {
  // 여기까지는 열쇠 없이도 온다. 그래서 만들고 설치해 보는 데에서 난 문제를 먼저 볼 수 있다.
  if (!process.env.TAURI_SIGNING_PRIVATE_KEY) {
    stop('저장소에 TAURI_SIGNING_PRIVATE_KEY 비밀 값이 없어 배포하지 못했습니다. README의 ‘처음 한 번’을 따라 넣은 다음 이 작업을 다시 돌리세요.');
  }
  const built = 'src-tauri/target/release/bundle/nsis';
  const name = readdirSync(built).find((file) => file.endsWith(`_${version}_x64-setup.exe`));
  if (!name) stop(`${built}에 ${version} 설치 파일이 없습니다.`);
  mkdirSync('release', { recursive: true });
  const setup = join('release', SETUP);
  copyFileSync(join(built, name), setup);
  // 버전까지 함께 서명해서, 옛 설치 파일을 새 버전이라고 속일 수 없게 한다. 열쇠에는 암호가 없다.
  execFileSync(process.execPath, [
    'node_modules/@tauri-apps/cli/tauri.js', 'signer', 'sign', '--password', '', '--app-version', version, setup,
  ], { stdio: 'inherit' });
  const latest = join('release', 'latest.json');
  writeFileSync(latest, JSON.stringify({
    version,
    notes: notes(),
    pub_date: new Date().toISOString(),
    platforms: { 'windows-x86_64': { signature: readFileSync(`${setup}.sig`, 'utf8'), url: `${site}/releases/download/${tag}/${SETUP}` } },
  }, null, 2));
  const page = join('release', 'notes.md');
  writeFileSync(page, `${notes()}\n\n쓰고 있던 앱에서는 사이드바 아래의 업데이트 버튼을 누르면 됩니다. 처음 설치할 때는 \`${SETUP}\`를 받으세요.\n`);
  // 파일을 모두 올린 다음에 공개된다. 그래서 받는 쪽에서 반쯤 올라간 버전을 보는 일은 없다.
  execFileSync('gh', [
    'release', 'create', tag, setup, latest, '--repo', repo, '--target', process.env.GITHUB_SHA,
    '--title', version, '--notes-file', page, '--latest',
  ], { stdio: 'inherit' });
}

const run = { plan, publish }[process.argv[2]];
if (!run) stop('plan이나 publish를 적어 주세요.');
await run();
