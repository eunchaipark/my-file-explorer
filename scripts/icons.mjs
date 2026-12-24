/**
 * 앱 아이콘을 만든다. `node scripts/icons.mjs`
 *
 * 앱 안에서 쓰는 노란 폴더에 흰 목록이 꽂혀 있는 그림이다. 색은 화면에서 쓰는 것과 같다(tokens.css).
 * 큰 그림 하나를 줄이면 작업 표시줄 크기에서 줄과 네모가 뭉개지므로, 크기마다 픽셀에 딱 맞는 자리에 새로 그린다.
 */

import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const OUT = new URL('../src-tauri/icons/', import.meta.url);

/** 화면 배율 100~400%에서 창, 작업 표시줄, 바탕 화면이 쓰는 크기 */
const SIZES = [16, 20, 24, 28, 30, 32, 36, 40, 48, 56, 60, 64, 72, 80, 96, 128, 256];

/**
 * 부분마다의 자리(픽셀).
 * back: 뒷면의 위 끝과 탭의 폭, step: 탭이 내려간 자리, card: 흰 목록의 왼쪽과 위, rows: 두 줄의 위 끝,
 * mark: 색 네모의 크기와 왼쪽, line: 글줄의 두께와 왼쪽, 두 줄의 길이, front: 앞면의 위 끝, end: 아래 끝
 */
const PLANS = {
  16: { back: [3, 6], step: 5, card: [2, 0], rows: [2, 6], mark: [3, 4], line: [1, 8, 4, 3], front: 10, end: 15 },
  20: { back: [4, 7], step: 6, card: [3, 1], rows: [3, 7], mark: [3, 5], line: [1, 9, 6, 4], front: 11, end: 19 },
  24: { back: [5, 9], step: 7, card: [4, 1], rows: [4, 8], mark: [3, 6], line: [1, 11, 7, 5], front: 13, end: 23 },
  28: { back: [5, 10], step: 8, card: [4, 1], rows: [4, 9], mark: [4, 6], line: [2, 12, 9, 6], front: 15, end: 27 },
  30: { back: [6, 11], step: 9, card: [5, 2], rows: [5, 10], mark: [4, 7], line: [2, 13, 9, 6], front: 16, end: 28 },
  32: { back: [6, 11], step: 9, card: [5, 2], rows: [5, 11], mark: [4, 8], line: [2, 14, 9, 6], front: 17, end: 30 },
};

function plan(size) {
  const at = (of256) => Math.round((of256 / 256) * size);
  return PLANS[size] ?? {
    back: [at(44), at(86)], step: at(71), card: [at(38), at(16)], rows: [at(39), at(83)],
    mark: [at(26), at(63)], line: [at(13), at(101), at(86), at(60)], front: at(126), end: at(239),
  };
}

function svg(size) {
  const { back: [top, tab], step, card: [left, up], rows, mark: [mark, x], line: [thick, from, long, short], front, end } = plan(size);
  const edge = size >= 30 ? Math.round(size / 32) : 0;
  const right = size - edge;
  const round = (size * 27) / 256;
  const slope = step - top;
  const fine = size >= 30;
  const row = rows[0] - Math.round((size * 8) / 256);
  const bar = (y, length, color) => `<rect x="${from}" y="${y + (mark - thick) / 2}" width="${length}" height="${thick}" rx="${size >= 36 ? thick / 2 : 0}" fill="${color}"/>`;
  const dot = (y, color) => `<rect x="${x}" y="${y}" width="${mark}" height="${mark}" rx="${mark * 0.27}" fill="${color}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <linearGradient id="back" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#E6AF43"/><stop offset="1" stop-color="#D2952A"/></linearGradient>
    <linearGradient id="front" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FBD477"/><stop offset="1" stop-color="#F3BC48"/></linearGradient>
    <filter id="cast" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="${size / 85}" stdDeviation="${size / 50}" flood-color="#6B430A" flood-opacity=".32"/></filter>
  </defs>
  <path d="M${edge} ${top + round}a${round} ${round} 0 0 1 ${round}-${round}h${tab - edge - round * 1.5}q${slope * 0.7} 0 ${slope * 1.1} ${slope * 0.45}L${tab + slope * 0.6} ${step}H${right - round}a${round} ${round} 0 0 1 ${round} ${round}V${end - round}a${round} ${round} 0 0 1-${round} ${round}H${edge + round}a${round} ${round} 0 0 1-${round}-${round}Z" fill="url(#back)"/>
  <g${fine ? ' filter="url(#cast)"' : ''}>
    ${fine ? '' : `<rect x="${left - 0.5}" y="${up - 0.5}" width="${size - left * 2 + 1}" height="${front}" rx="${size * 0.1}" fill="#000" fill-opacity=".14"/>`}
    <rect x="${left}" y="${up}" width="${size - left * 2}" height="${front - up + round}" rx="${size * 0.08}" fill="#FFF"/>
  </g>
  ${size >= 36 ? `<rect x="${x - (rows[0] - row) - Math.round(size / 100)}" y="${row}" width="${size - 2 * (x - (rows[0] - row) - Math.round(size / 100))}" height="${mark + 2 * (rows[0] - row)}" rx="${size * 0.043}" fill="#D6E9FF"/>` : ''}
  ${dot(rows[0], '#2B55B8')}${bar(rows[0], long, '#56585E')}
  ${dot(rows[1], '#1F7F49')}${bar(rows[1], short, '#ADAFB5')}
  <path d="M${edge} ${front + round}a${round} ${round} 0 0 1 ${round}-${round}H${right - round}a${round} ${round} 0 0 1 ${round} ${round}V${end - round}a${round} ${round} 0 0 1-${round} ${round}H${edge + round}a${round} ${round} 0 0 1-${round}-${round}Z" fill="url(#front)"${fine ? ' filter="url(#cast)"' : ''}/>
</svg>
`;
}

/** 여러 크기의 PNG를 하나로 묶은 ico. 머리 6바이트, 장마다 16바이트, 그 뒤로 그림이 이어진다. */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size % 256, at);
    head.writeUInt8(size % 256, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map(({ png }) => png)]);
}

const browser = await chromium.launch();
const page = await browser.newPage();
const images = [];
for (const size of SIZES) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body { margin: 0 } svg { display: block }</style>${svg(size)}`);
  images.push({ size, png: await page.screenshot({ omitBackground: true }) });
}
await browser.close();

const only = (size) => images.find((image) => image.size === size).png;
writeFileSync(new URL('icon.ico', OUT), ico(images));
writeFileSync(new URL('32x32.png', OUT), only(32));
writeFileSync(new URL('128x128.png', OUT), only(128));
writeFileSync(new URL('128x128@2x.png', OUT), only(256));
writeFileSync(new URL('icon.svg', OUT), svg(256));
