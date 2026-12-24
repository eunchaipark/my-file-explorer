/** 시험에 쓸 파일을 그 자리에서 만든다. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

/** 3초짜리 160 × 90 영상. 소리는 없다. mp4는 특허가 걸린 형식이라 리눅스의 크로미엄에서는 나오지 않는다. */
export const video = (ext: 'webm' | 'mp4' = 'webm') => readFileSync(join(import.meta.dirname, `files/walk.${ext}`));

interface PdfOptions {
  /** 목차의 제목과 쪽. 0부터 센다. */
  outline?: [title: string, page: number][];
  locked?: boolean;
}

const utf16 = (text: string) => `<${Buffer.from(text, 'utf16le').swap16().toString('hex')}>`;

/** 쪽마다 적을 글. 글꼴은 넣지 않아서, 여는 쪽이 한글 글꼴을 대신 찾아야 한다. */
export function pdf(pages: string[], { outline = [], locked = false }: PdfOptions = {}): Buffer {
  const last = 3 + pages.length * 2;
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${outline.length ? `/Outlines ${last + 1} 0 R` : ''} >>`,
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type0 /BaseFont /HYSMyeongJo-Medium /Encoding /UniKS-UCS2-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0'
      + ' /BaseFont /HYSMyeongJo-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 1 >> /DW 1000 >>] >>',
    ...pages.flatMap((text, i) => {
      const content = `BT /F 20 Tf 60 760 Td 30 TL ${text.split('\n').map((line) => `${utf16(line)} Tj T*`).join(' ')} ET`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ];
    }),
  ];
  if (outline.length) {
    objects.push(`<< /First ${last + 2} 0 R /Last ${last + 1 + outline.length} 0 R /Count ${outline.length} >>`);
    outline.forEach(([title, page], i) => objects.push(
      `<< /Title ${utf16(`\uFEFF${title}`)} /Parent ${last + 1} 0 R /Dest [${4 + page * 2} 0 R /Fit]`
      + `${i ? ` /Prev ${last + 1 + i} 0 R` : ''}${i < outline.length - 1 ? ` /Next ${last + 3 + i} 0 R` : ''} >>`,
    ));
  }
  let file = '%PDF-1.7\n';
  const starts = objects.map((body, i) => {
    const start = file.length;
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return start;
  });
  const secret = locked ? `/Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O <${'5a'.repeat(32)}> /U <${'a5'.repeat(32)}> >> /ID [<00> <00>]` : '';
  const xref = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((start) => `${String(start).padStart(10, '0')} 00000 n \n`).join('')}`;
  return Buffer.from(`${file}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${secret} >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1');
}

/** 압축하지 않고 담기만 한 zip */
export function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [path, text] of Object.entries(files)) {
    const [name, data] = [Buffer.from(path), Buffer.from(text)];
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(0x0800, 2);
    // 2026년 10월 18일 14:13
    head.writeUInt16LE((14 << 11) | (13 << 5), 6);
    head.writeUInt16LE((46 << 9) | (10 << 5) | 18, 8);
    head.writeUInt32LE(crc32(data), 10);
    head.writeUInt32LE(data.length, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(name.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    list.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), head, place, name);
    const part = [Buffer.from('PK\x03\x04', 'latin1'), head, name, data];
    parts.push(...part);
    at += part.reduce((sum, one) => sum + one.length, 0);
  }
  const count = Object.keys(files).length;
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(Buffer.concat(list).length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...list, end]);
}

/** 한 가지 색으로 칠한 그림 */
export function png(width: number, height: number, [red, green, blue] = [90, 140, 200]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  const line = Buffer.concat([Buffer.from([0]), ...Array.from({ length: width }, () => Buffer.from([red!, green!, blue!]))]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => line));
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

/** 소리가 없는 wav */
export function wav(seconds: number): Buffer {
  const rate = 8000;
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + seconds * rate, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.set([1, 0, 1, 0], 20);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate, 28);
  head.set([1, 0, 8, 0], 32);
  head.write('data', 36);
  head.writeUInt32LE(seconds * rate, 40);
  return Buffer.concat([head, Buffer.alloc(seconds * rate, 128)]);
}
