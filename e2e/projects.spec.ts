import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type App } from './app';

/** 진짜 빌드 도구는 몇 분씩 걸려서, 프로젝트에 든 `gradlew`를 정해 둔 대로 적고 만드는 것으로 바꿔 둔다. */
function plant(app: App, dir: string, script: string, sdk = true) {
  app.files({
    [`${dir}/settings.gradle`]: "include ':app'\n",
    [`${dir}/app/build.gradle`]: "plugins { id 'com.android.application' }\n",
    [`${dir}/gradle/wrapper/gradle-wrapper.properties`]: 'distributionUrl=https\\://services.gradle.org/distributions/gradle-8.10.2-bin.zip\n',
    [`${dir}/gradlew`]: `#!/bin/sh\n${script}\n`,
    '.jdks/jdk-17/bin/javac': '', '.jdks/jdk-17/release': 'JAVA_VERSION="17.0.9"\n', ...(sdk && { 'Android/Sdk/': '' }),
  });
  chmodSync(app.path(dir, 'gradlew'), 0o755);
}
/** 시험용 APK를 만들고 끝낸다. */
const MAKE = 'mkdir -p app/build/outputs/apk/debug\necho apk > app/build/outputs/apk/debug/app-debug.apk\necho "BUILD SUCCESSFUL in 1s"';
/** 폴더에 `go`가 생길 때까지 기다린다. */
const WAIT = 'while [ ! -e go ]; do sleep 0.05; done';

const button = (app: App) => app.page.getByRole('button', { name: '프로젝트', exact: true });
const here = (app: App) => app.page.locator('.crumbs [aria-current="page"]');
const line = (app: App) => app.page.locator('.job[data-build]');
const items = (app: App) => app.page.locator('.menu').last().locator('.menu-item > .cut').allTextContents();

async function press(app: App, label: string) {
  await button(app).click();
  await app.menu(label).click();
}
async function agree(app: App) {
  await press(app, 'APK 만들기');
  await app.page.getByRole('dialog').getByRole('button', { name: '빌드 실행' }).click();
}

test('앱 프로젝트에서는 버튼 하나로 만들고, 실행할 명령은 처음 한 번만 묻는다', async ({ app }) => {
  plant(app, 'dev/budget', `echo ran >> runs\n${MAKE}`);
  await app.start();
  const { page } = app;
  const dialog = page.getByRole('dialog');
  await app.go(app.path('dev'));
  await expect(app.row('budget')).toBeVisible();
  await expect(button(app)).toHaveCount(0);
  await app.go(app.path('dev/budget'));

  await button(app).click();
  await expect(page.locator('.menu-title')).toHaveText('Android 프로젝트');
  expect(await items(app)).toEqual(['APK 만들기', '배포용 APK 만들기', '스토어용 묶음 만들기', '보내기용으로 묶기']);
  await app.menu('APK 만들기').click();
  await expect(dialog).toContainText('‘budget’에서 빌드를 실행할까요?');
  await expect(dialog.locator('.command')).toHaveText('gradlew assembleDebug --no-daemon --console=plain');
  await expect(dialog).toContainText(app.path('dev/budget'));
  await dialog.getByRole('button', { name: '취소' }).click();
  await expect(dialog).toHaveCount(0);
  expect(app.has('dev/budget/runs')).toBe(false);

  await press(app, 'APK 만들기');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Enter');
  await expect.poll(() => app.selected()).toEqual(['app-debug.apk']);
  await expect(here(app)).toHaveText('debug');
  await expect(line(app)).toContainText('‘app-debug.apk’를 만들었습니다');
  // 만든 파일을 보고 있으니 알림은 조금 뒤에 스스로 물러난다.
  await expect(line(app)).toHaveCount(0, { timeout: 9_000 });

  await app.go(app.path('dev/budget'));
  await press(app, 'APK 만들기');
  await expect.poll(() => app.selected()).toEqual(['app-debug.apk']);
  await expect(dialog).toHaveCount(0);
  expect(app.read('dev/budget/runs')).toBe('ran\nran\n');

  // 다른 것을 만드는 명령은 새로 묻는다.
  await app.go(app.path('dev/budget'));
  await press(app, '배포용 APK 만들기');
  await expect(dialog.locator('.command')).toContainText('assembleRelease');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: '더보기' }).click();
  await app.menu('설정').click();
  await expect(dialog).toContainText('프로젝트 1개에서 앱을 만들 때 묻지 않고 바로 실행합니다');
  await dialog.getByRole('button', { name: '모두 다시 묻기' }).click();
  await expect(dialog.getByRole('button', { name: '모두 다시 묻기' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await press(app, 'APK 만들기');
  await expect(dialog).toContainText('빌드를 실행할까요?');
});

test('만드는 동안 무엇을 하고 있는지 보여 주고, 그만두면 바로 멈춘다', async ({ app }) => {
  plant(app, 'dev/budget', `for n in 1 2 3; do echo "> Task :app:step$n"; done\necho $$ > pid\n${WAIT}\n${MAKE}`);
  await app.start();
  const { page } = app;
  const dialog = page.getByRole('dialog');
  await app.go(app.path('dev/budget'));
  await agree(app);
  await expect(line(app)).toContainText('시험용 APK를 만드는 중');
  await expect(line(app)).toContainText('> Task :app:step3');

  // 만들고 있는 동안에는 새로 시키는 대신 진행을 본다.
  await button(app).click();
  expect(await items(app)).toEqual(['빌드 진행 보기', '빌드 그만두기', '보내기용으로 묶기']);
  await app.menu('빌드 진행 보기').click();
  await expect(dialog.getByRole('log')).toContainText('> Task :app:step1\n> Task :app:step2\n> Task :app:step3');
  await expect(dialog).toContainText(/budget · [\d]+초/);
  await dialog.getByRole('button', { name: '빌드 그만두기' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(app.toast()).toContainText('빌드를 그만두었습니다');
  await expect(line(app)).toHaveCount(0);
  const pid = app.read('dev/budget/pid')!.trim();
  await expect.poll(() => existsSync(`/proc/${pid}`)).toBe(false);
  await button(app).click();
  await expect(app.menu('APK 만들기')).toBeVisible();
});

test('진행을 보고 있는 창은 다 되면 만든 파일을 보여 준다', async ({ app }) => {
  plant(app, 'dev/budget', `echo "> Task :app:step1"\n${WAIT}\n${MAKE}`);
  await app.start();
  const { page } = app;
  const dialog = page.getByRole('dialog');
  await app.go(app.path('dev/budget'));
  await agree(app);
  await line(app).getByRole('button', { name: '기록 보기' }).click();
  await expect(dialog.getByRole('log')).toContainText('step1');
  writeFileSync(app.path('dev/budget/go'), '');
  await expect(dialog).toContainText('시험용 APK를 만들었습니다');
  await expect(dialog.locator('.made')).toHaveText('app-debug.apk');
  await expect(dialog.getByRole('log')).toContainText('BUILD SUCCESSFUL');
  // 읽던 창이 있으면 폴더를 바꾸지 않는다.
  await expect(here(app)).toHaveText('budget');
  await dialog.getByRole('button', { name: '폴더에서 보기' }).click();
  await expect.poll(() => app.selected()).toEqual(['app-debug.apk']);
});

test('다른 일을 하고 있었으면 보던 폴더를 그대로 두고 아래에 알린다', async ({ app }) => {
  plant(app, 'dev/budget', `${WAIT}\n${MAKE}`);
  app.files({ 'Documents/가.txt': '' });
  await app.start();
  await app.go(app.path('dev/budget'));
  await agree(app);
  await expect(line(app)).toContainText('만드는 중');
  await app.go(app.path('Documents'));
  await app.row('가.txt').click();
  writeFileSync(app.path('dev/budget/go'), '');
  await expect(line(app)).toContainText('‘app-debug.apk’를 만들었습니다');
  await expect(line(app)).toContainText(app.path('dev/budget/app/build/outputs/apk/debug'));
  expect(await app.selected()).toEqual(['가.txt']);
  await line(app).getByRole('button', { name: '폴더에서 보기' }).click();
  await expect.poll(() => app.selected()).toEqual(['app-debug.apk']);
  await expect(line(app)).toHaveCount(0);
});

test('실패하면 까닭을 보여 주고, 고친 다음 그 자리에서 다시 만든다', async ({ app }) => {
  plant(app, 'dev/budget', `echo "> Task :app:compileDebugKotlin FAILED"
if [ ! -e fixed ]; then
  echo "e: file:///x/Main.kt:3:5 Unresolved reference 'total'."
  echo; echo "* What went wrong:"; echo "Compilation error. See log for more details"; echo
  exit 1
fi
${MAKE}`);
  await app.start();
  const { page } = app;
  const dialog = page.getByRole('dialog');
  await app.go(app.path('dev/budget'));
  await agree(app);
  await expect(dialog).toContainText('시험용 APK를 만들지 못했습니다');
  await expect(dialog).toContainText('코드에 고칠 곳이 있습니다');
  await expect(dialog.locator('.reason')).toContainText("Main.kt:3:5 Unresolved reference 'total'.");
  await expect(dialog.locator('.reason')).not.toContainText('compileDebugKotlin');
  await dialog.getByRole('button', { name: '기록 전체 보기' }).click();
  await expect(dialog.getByRole('log')).toContainText('compileDebugKotlin FAILED');
  await dialog.getByRole('button', { name: '닫기' }).click();

  await expect(line(app)).toContainText('시험용 APK를 만들지 못했습니다');
  await line(app).getByRole('button', { name: '자세히' }).click();
  writeFileSync(app.path('dev/budget/fixed'), '');
  await dialog.getByRole('button', { name: '다시 시도' }).click();
  await expect.poll(() => app.selected()).toEqual(['app-debug.apk']);
  await expect(dialog).toHaveCount(0);
  await expect(line(app)).toHaveCount(1);
});

test('갖춰야 하는 것이 없으면 무엇인지 알려 주고, 갖추면 이어서 만든다', async ({ app }) => {
  plant(app, 'dev/budget', MAKE, false);
  await app.start({ ANDROID_HOME: '', ANDROID_SDK_ROOT: '' });
  const dialog = app.page.getByRole('dialog');
  await app.go(app.path('dev/budget'));
  await press(app, 'APK 만들기');
  await expect(dialog).toContainText('Android SDK가 필요합니다');
  await expect(dialog.getByRole('button', { name: 'Android 스튜디오 받기' })).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: '다시 확인' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('아직 찾지 못했습니다');
  app.files({ 'Android/Sdk/': '' });
  await dialog.getByRole('button', { name: '다시 확인' }).click();
  await expect(dialog).toContainText('‘budget’에서 빌드를 실행할까요?');
});

const SHOP = {
  'dev/shop/package.json': '{"name": "shop"}', 'dev/shop/package-lock.json': '{}', 'dev/shop/src/main.js': 'const a = 1;', 'dev/shop/.env': 'KEY=1',
  'dev/shop/node_modules/a/index.js': 'x'.repeat(5000), 'dev/shop/dist/main.js': 'y', 'dev/shop/.git/HEAD': 'ref', 'dev/shop/.git/config': 'c', 'dev/shop/.gitignore': 'dist\n',
};
/** zip에 든 파일. 이름은 압축하지 않고 적혀 있다. */
const inside = (app: App, zip: string) => {
  const bytes = readFileSync(app.path(zip)).toString('latin1');
  return ['shop/src/main.js', 'shop/package-lock.json', 'shop/.gitignore', 'shop/.env', 'shop/.git/HEAD', 'shop/node_modules', 'shop/dist'].filter((name) => bytes.includes(name));
};

test('보내기용으로 묶으면 다시 생기는 것과 비밀 파일을 빼고 zip을 만든다', async ({ app }) => {
  app.files(SHOP);
  await app.start();
  const { page } = app;
  const dialog = page.getByRole('dialog');
  await app.go(app.path('dev/shop'));
  await button(app).click();
  await expect(page.locator('.menu-title')).toHaveText('JavaScript 프로젝트');
  expect(await items(app)).toEqual(['보내기용으로 묶기']);
  await app.menu('보내기용으로 묶기').click();
  await expect(dialog.locator('.left-out li')).toHaveText(['dist', 'node_modules']);
  await expect(dialog.getByRole('checkbox', { name: 'Git 기록' })).not.toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: '비밀번호나 열쇠' })).not.toBeChecked();
  await expect(dialog).toContainText('파일 4개');
  await page.keyboard.press('Enter');
  await expect(app.toast()).toContainText('‘shop.zip’으로 묶었습니다');
  expect(inside(app, 'dev/shop.zip')).toEqual(['shop/src/main.js', 'shop/package-lock.json', 'shop/.gitignore']);

  // 프로젝트 폴더의 바깥에 생겼으니 거기로 데려다준다.
  await app.toast().getByRole('button', { name: '폴더에서 보기' }).click();
  await expect.poll(() => app.selected()).toEqual(['shop.zip']);
  await page.keyboard.press('Control+z');
  await expect.poll(() => app.has('dev/shop.zip')).toBe(false);
});

test('묶을 때 더 넣을 것과 저장할 곳을 고른다', async ({ app }) => {
  app.files(SHOP);
  await app.start();
  const { page } = app;
  const dialog = page.getByRole('dialog');
  await app.go(app.path('dev'));
  await app.row('shop').click({ button: 'right' });
  await app.menu('프로젝트').hover();
  await page.locator('.menu').last().locator('.menu-item', { hasText: '보내기용으로 묶기' }).click();
  await dialog.getByRole('checkbox', { name: 'Git 기록' }).click();
  await expect(dialog).toContainText('파일 6개');
  await dialog.getByRole('button', { name: '바꾸기' }).click();
  await dialog.getByLabel('폴더', { exact: true }).fill(app.path('Documents'));
  await dialog.getByRole('button', { name: '선택' }).click();
  // 다녀와도 골라 둔 것이 그대로다.
  await expect(dialog.getByRole('checkbox', { name: 'Git 기록' })).toBeChecked();
  await expect(dialog).toContainText(app.path('Documents'));
  await dialog.getByRole('checkbox', { name: '비밀번호나 열쇠' }).click();
  await dialog.getByRole('button', { name: '묶기' }).click();
  await expect.poll(() => app.has('Documents/shop.zip')).toBe(true);
  await expect(app.toast()).toContainText('묶었습니다');
  expect(inside(app, 'Documents/shop.zip')).toEqual(['shop/src/main.js', 'shop/package-lock.json', 'shop/.gitignore', 'shop/.env', 'shop/.git/HEAD']);
  expect(app.has('dev/shop.zip')).toBe(false);
});

test('프로젝트 버튼은 표시 파일이 생기면 나오고, 다시 누르면 메뉴가 닫힌다', async ({ app }) => {
  app.files({ 'dev/new/가.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('dev/new'));
  await expect(app.row('가.txt')).toBeVisible();
  await expect(button(app)).toHaveCount(0);
  app.files({ 'dev/new/package.json': '{}' });
  await expect(button(app)).toBeVisible();
  for (const name of ['프로젝트', '더보기']) {
    const opener = page.locator('.toolbar').getByRole('button', { name, exact: true });
    await opener.click();
    await expect(page.locator('.menu')).toBeVisible();
    await expect(opener).toHaveAttribute('aria-expanded', 'true');
    await opener.click();
    await expect(page.locator('.menu')).toHaveCount(0);
    await expect(opener).toHaveAttribute('aria-expanded', 'false');
    // 한 번 더 누르면 다시 열린다.
    await opener.click();
    await expect(page.locator('.menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.menu')).toHaveCount(0);
  }
});
