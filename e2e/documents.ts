/** 시험에 쓸 한글과 오피스 문서를 그 자리에서 만든다. */

import { HwpDocument, initSync } from '@rhwp/core';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { zip } from './made';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const LINKS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006';
const FORMAT = 'application/vnd.openxmlformats-officedocument';

const safe = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

interface Part {
  text: string | Uint8Array;
  /** 문서에서 맡은 일. 그림처럼 확장자로 아는 것에는 없다. */
  type?: string;
  /** 이 파일이 가리키는 다른 파일. 이름과 종류와 자리 */
  links?: [id: string, kind: string, target: string][];
}

/** 오피스 문서는 여러 파일을 묶은 zip이다. 첫 파일이 본문이다. */
function office(parts: Record<string, Part>): Buffer {
  const [main] = Object.keys(parts);
  const files: Record<string, string | Uint8Array> = {};
  const types: string[] = [];
  const write = (path: string, links: Part['links']) => {
    const folder = path.slice(0, path.lastIndexOf('/') + 1);
    files[`${folder}_rels/${path.slice(folder.length)}.rels`] = `${XML}<Relationships xmlns="${LINKS}">${
      links!.map(([id, kind, target]) => `<Relationship Id="${id}" Type="${OFFICE}/${kind}" Target="${target}"/>`).join('')}</Relationships>`;
  };
  write('', [['rId1', 'officeDocument', main!]]);
  for (const [path, { text, type, links }] of Object.entries(parts)) {
    files[path] = typeof text === 'string' ? XML + text : text;
    if (type) types.push(`<Override PartName="/${path}" ContentType="${FORMAT}.${type}+xml"/>`);
    if (links) write(path, links);
  }
  return zip({
    '[Content_Types].xml': `${XML}<Types xmlns="${TYPES}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
      + `<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${types.join('')}</Types>`,
    ...files,
  });
}

// ── 엑셀 ──────────────────────────────────────────────────────

const CELL_STYLES = ['plain', 'title', 'head', 'money', 'date', 'percent'] as const;
type CellStyle = (typeof CELL_STYLES)[number];
/** 날짜는 엑셀처럼 1900년부터 센 날수로 적는다. */
type Made = string | number | null | { value: string | number; style?: CellStyle; formula?: string; /** 서식의 번호나 적어 둔 서식 */ code?: string | number };

export interface SheetMade {
  rows: Made[][];
  /** 열 너비. 글자 수로 센다. */
  widths?: number[];
  merges?: string[];
  /** 고정할 줄과 열의 수 */
  freeze?: [rows: number, columns: number];
  hidden?: boolean;
  /** 탭의 색 */
  tone?: string;
  /** 막대 차트. 이름과 값이 있는 칸과, 왼쪽 위와 오른쪽 아래 칸(0부터) */
  chart?: { names: string; values: string; from: [column: number, row: number]; to: [column: number, row: number]; color: string };
}

/** `codes`는 정해 둔 모양 뒤에 차례로 붙는다. */
const styles = (codes: (string | number)[]) => `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="${codes.length + 1}"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/>${
  codes.map((code, i) => (typeof code === 'string' ? `<numFmt numFmtId="${200 + i}" formatCode="${safe(code)}"/>` : '')).join('')}</numFmts>
<fonts count="3"><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><sz val="16"/><name val="맑은 고딕"/></font><font><b/><sz val="11"/><name val="맑은 고딕"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE6F1"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${codes.length + 6}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>${
  codes.map((code, i) => `<xf numFmtId="${typeof code === 'string' ? 200 + i : code}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join('')}</cellXfs>
</styleSheet>`;

const letter = (column: number): string => (column < 26 ? '' : letter(Math.floor(column / 26) - 1)) + String.fromCharCode(65 + (column % 26));

function cell(made: Made, row: number, column: number, codes: (string | number)[]): string {
  if (made === null) return '';
  const { value, style = 'plain', formula, code } = typeof made === 'object' ? made : { value: made };
  if (code !== undefined && !codes.includes(code)) codes.push(code);
  const at = `r="${letter(column)}${row + 1}" s="${code === undefined ? CELL_STYLES.indexOf(style) : CELL_STYLES.length + codes.indexOf(code)}"`;
  if (typeof value === 'number') return `<c ${at}>${formula ? `<f>${safe(formula)}</f>` : ''}<v>${value}</v></c>`;
  return `<c ${at} t="inlineStr"><is><t xml:space="preserve">${safe(value)}</t></is></c>`;
}

export function xlsx(sheets: Record<string, SheetMade>): Buffer {
  const list = Object.entries(sheets);
  const codes: (string | number)[] = [];
  const parts: Record<string, Part> = {
    'xl/workbook.xml': {
      type: 'spreadsheetml.sheet.main',
      text: `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${OFFICE}"><sheets>${
        list.map(([name, { hidden }], i) => `<sheet name="${safe(name)}" sheetId="${i + 1}"${hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
      links: [...list.map((_, i): [string, string, string] => [`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`]), ['rIdS', 'styles', 'styles.xml']],
    },
  };
  list.forEach(([name, { rows, widths, merges, freeze, tone, chart }], i) => {
    const pane = freeze && `<pane${freeze[1] ? ` xSplit="${freeze[1]}"` : ''}${freeze[0] ? ` ySplit="${freeze[0]}"` : ''} topLeftCell="${letter(freeze[1])}${freeze[0] + 1}" activePane="${
      freeze[0] && freeze[1] ? 'bottomRight' : freeze[0] ? 'bottomLeft' : 'topRight'}" state="frozen"/>`;
    parts[`xl/worksheets/sheet${i + 1}.xml`] = {
      type: 'spreadsheetml.worksheet',
      text: `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${OFFICE}">${tone ? `<sheetPr><tabColor rgb="FF${tone}"/></sheetPr>` : ''}`
        + `<sheetViews><sheetView workbookViewId="0">${pane ?? ''}</sheetView></sheetViews>`
        + (widths ? `<cols>${widths.map((width, at) => `<col min="${at + 1}" max="${at + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>` : '')
        + `<sheetData>${rows.map((row, at) => {
          const tall = row.some((made) => typeof made === 'object' && made?.style === 'title') ? ' ht="26" customHeight="1"' : '';
          return `<row r="${at + 1}"${tall}>${row.map((made, column) => cell(made, at, column, codes)).join('')}</row>`;
        }).join('')}</sheetData>`
        + (merges ? `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : '')
        + (chart ? '<drawing r:id="rId1"/>' : '') + '</worksheet>',
      links: chart && [['rId1', 'drawing', `../drawings/drawing${i + 1}.xml`]],
    };
    if (!chart) return;
    const spot = ([column, row]: [number, number]) => `<xdr:col>${column}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff>`;
    parts[`xl/drawings/drawing${i + 1}.xml`] = {
      type: 'drawing',
      text: `<xdr:wsDr xmlns:xdr="${DRAWING}/spreadsheetDrawing" xmlns:a="${DRAWING}/main"><xdr:twoCellAnchor><xdr:from>${spot(chart.from)}</xdr:from><xdr:to>${spot(chart.to)}</xdr:to>`
        + '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="차트"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>'
        + `<a:graphic><a:graphicData uri="${DRAWING}/chart"><c:chart xmlns:c="${DRAWING}/chart" xmlns:r="${OFFICE}" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`,
      links: [['rId1', 'chart', `../charts/chart${i + 1}.xml`]],
    };
    const whole = (range: string) => `'${name}'!${range.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}`;
    /** 차트에는 칸의 값이 한 번 더 적혀 있다. */
    const kept = (range: string) => {
      const [, column, from, to] = /^([A-Z])(\d+):[A-Z](\d+)$/.exec(range)!;
      const values = rows.slice(Number(from) - 1, Number(to)).map((row) => row[column!.charCodeAt(0) - 65] ?? '').map((made) => (typeof made === 'object' ? made.value : made));
      return `<c:ptCount val="${values.length}"/>${values.map((value, at) => `<c:pt idx="${at}"><c:v>${safe(String(value))}</c:v></c:pt>`).join('')}`;
    };
    parts[`xl/charts/chart${i + 1}.xml`] = {
      type: 'drawingml.chart',
      text: `<c:chartSpace xmlns:c="${DRAWING}/chart" xmlns:a="${DRAWING}/main"><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>`
        + `<c:ser><c:idx val="0"/><c:order val="0"/><c:spPr><a:solidFill><a:srgbClr val="${chart.color}"/></a:solidFill></c:spPr>`
        + `<c:cat><c:strRef><c:f>${whole(chart.names)}</c:f><c:strCache>${kept(chart.names)}</c:strCache></c:strRef></c:cat>`
        + `<c:val><c:numRef><c:f>${whole(chart.values)}</c:f><c:numCache>${kept(chart.values)}</c:numCache></c:numRef></c:val></c:ser>`
        + '<c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="2"/></c:catAx>'
        + '<c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:crossAx val="1"/></c:valAx></c:plotArea><c:plotVisOnly val="1"/></c:chart></c:chartSpace>',
    };
  });
  parts['xl/styles.xml'] = { type: 'spreadsheetml.styles', text: styles(codes) };
  return office(parts);
}

// ── 워드 ──────────────────────────────────────────────────────

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
/** 화면의 1픽셀을 문서의 단위(EMU)로 */
const PIXEL = 9525;

/** 문단 하나, 또는 표나 그림. `lines`는 한 문단 안에서 줄을 일부러 바꾼 것이다. */
type Block =
  | string
  | { heading: string }
  | { lines: string[] }
  | { text: string; note: string }
  | { rows: string[][] }
  | { picture: Buffer; width: number; height: number }
  | { formula: string }
  | 'new page';

const run = (text: string, looks = '') => `<w:r>${looks && `<w:rPr>${looks}</w:rPr>`}<w:t xml:space="preserve">${safe(text)}</w:t></w:r>`;
const paragraph = (inside: string, looks = '') => `<w:p>${looks && `<w:pPr>${looks}</w:pPr>`}${inside}</w:p>`;

export function docx(blocks: Block[], { header, footer }: { header?: string; footer?: string } = {}): Buffer {
  const notes: string[] = [];
  const pictures: Buffer[] = [];
  const body = blocks.map((block) => {
    if (block === 'new page') return paragraph('<w:r><w:br w:type="page"/></w:r>');
    if (typeof block === 'string') return paragraph(run(block));
    if ('heading' in block) return paragraph(run(block.heading, '<w:b/><w:sz w:val="36"/>'), '<w:pStyle w:val="1"/><w:keepNext/>');
    if ('lines' in block) return paragraph(block.lines.map((line) => run(line)).join('<w:r><w:br/></w:r>'));
    if ('note' in block) return paragraph(`${run(block.text)}<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="${notes.push(block.note)}"/></w:r>`);
    if ('formula' in block) return paragraph(`<m:oMath><m:r><m:t>${safe(block.formula)}</m:t></m:r></m:oMath>`);
    if ('picture' in block) {
      const [id, size] = [pictures.push(block.picture), `cx="${block.width * PIXEL}" cy="${block.height * PIXEL}"`];
      return paragraph(`<w:r><w:drawing><wp:inline><wp:extent ${size}/><wp:docPr id="${id}" name="그림 ${id}"/><a:graphic><a:graphicData uri="${DRAWING}/picture"><pic:pic>`
        + `<pic:nvPicPr><pic:cNvPr id="${id}" name="그림 ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdP${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
        + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`);
    }
    const line = '<w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/>';
    const width = Math.floor(9000 / block.rows[0]!.length);
    return `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>${line}</w:tblBorders></w:tblPr><w:tblGrid>${block.rows[0]!.map(() => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${
      block.rows.map((row) => `<w:tr>${row.map((text) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${paragraph(run(text))}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
  }).join('');
  const names = `xmlns:w="${WORD}" xmlns:r="${OFFICE}" xmlns:wp="${DRAWING}/wordprocessingDrawing" xmlns:a="${DRAWING}/main" xmlns:pic="${DRAWING}/picture"`
    + ' xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
  const page = (kind: string) => `<w:r><w:fldChar w:fldCharType="${kind}"/></w:r>`;
  const parts: Record<string, Part> = {
    'word/document.xml': {
      type: 'wordprocessingml.document.main',
      text: `<w:document ${names}><w:body>${body}<w:sectPr>${header ? '<w:headerReference w:type="default" r:id="rIdH"/>' : ''}${footer ? '<w:footerReference w:type="default" r:id="rIdF"/>' : ''}`
        + '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1701" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:body></w:document>',
      links: [
        ['rIdS', 'styles', 'styles.xml'], ...(notes.length ? [['rIdN', 'footnotes', 'footnotes.xml'] as [string, string, string]] : []),
        ...(header ? [['rIdH', 'header', 'header1.xml'] as [string, string, string]] : []), ...(footer ? [['rIdF', 'footer', 'footer1.xml'] as [string, string, string]] : []),
        ...pictures.map((_, i): [string, string, string] => [`rIdP${i + 1}`, 'image', `media/image${i + 1}.png`]),
      ],
    },
    'word/styles.xml': {
      type: 'wordprocessingml.styles',
      text: `<w:styles xmlns:w="${WORD}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="맑은 고딕" w:eastAsia="맑은 고딕" w:hAnsi="맑은 고딕"/><w:sz w:val="20"/></w:rPr></w:rPrDefault>`
        + '<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
        + '<w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="1"><w:name w:val="heading 1"/><w:basedOn w:val="a"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>',
    },
  };
  if (notes.length) {
    const note = (id: number, inside: string, kind = '') => `<w:footnote w:id="${id}"${kind}>${paragraph(inside)}</w:footnote>`;
    parts['word/footnotes.xml'] = {
      type: 'wordprocessingml.footnotes',
      text: `<w:footnotes ${names}>${note(-1, '<w:r><w:separator/></w:r>', ' w:type="separator"')}${note(0, '<w:r><w:continuationSeparator/></w:r>', ' w:type="continuationSeparator"')}${
        notes.map((text, i) => note(i + 1, `<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r>${run(` ${text}`)}`)).join('')}</w:footnotes>`,
    };
  }
  if (header) parts['word/header1.xml'] = { type: 'wordprocessingml.header', text: `<w:hdr ${names}>${paragraph(run(header), '<w:jc w:val="right"/>')}</w:hdr>` };
  if (footer) {
    parts['word/footer1.xml'] = {
      type: 'wordprocessingml.footer',
      text: `<w:ftr ${names}>${paragraph(`${run(footer)}${page('begin')}<w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>${page('separate')}${run('1')}${page('end')}`, '<w:jc w:val="center"/>')}</w:ftr>`,
    };
  }
  pictures.forEach((text, i) => (parts[`word/media/image${i + 1}.png`] = { text }));
  return office(parts);
}

// ── PPT ───────────────────────────────────────────────────────

const SLIDES = 'http://schemas.openxmlformats.org/presentationml/2006/main';

export interface SlideMade {
  title: string;
  /** 문단마다 하나 */
  lines?: string[];
  table?: string[][];
  picture?: { file: Buffer; x: number; y: number; width: number; height: number };
  /** 발표자 노트 */
  notes?: string;
  /** 발표할 때 건너뛰는 슬라이드 */
  hidden?: boolean;
  /** 바탕의 색 */
  back?: string;
}

/** 16:9 슬라이드의 너비와 높이. 100%일 때의 픽셀 */
const SLIDE = { width: 1280, height: 720 };
const place = (tag: string, x: number, y: number, width: number, height: number) => `<${tag}><a:off x="${x * PIXEL}" y="${y * PIXEL}"/><a:ext cx="${width * PIXEL}" cy="${height * PIXEL}"/></${tag}>`;
const typed = (lines: string[], size: number, looks = '') => lines.map((line) => `<a:p><a:r><a:rPr lang="ko-KR" sz="${size * 100}"${looks}/><a:t>${safe(line)}</a:t></a:r></a:p>`).join('');

function shape(id: number, name: string, box: [number, number, number, number], text: string, kind = ''): string {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr>${kind && `<p:ph type="${kind}"/>`}</p:nvPr></p:nvSpPr>`
    + `<p:spPr>${place('a:xfrm', ...box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${text}</p:txBody></p:sp>`;
}

export function pptx(slides: SlideMade[]): Buffer {
  const names = `xmlns:p="${SLIDES}" xmlns:a="${DRAWING}/main" xmlns:r="${OFFICE}"`;
  const tree = (inside: string) => `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${inside}</p:spTree>`;
  const TONES = ['dk1:000000', 'lt1:FFFFFF', 'dk2:44546A', 'lt2:E7E6E6', 'accent1:4472C4', 'accent2:ED7D31', 'accent3:A5A5A5', 'accent4:FFC000', 'accent5:5B9BD5', 'accent6:70AD47', 'hlink:0563C1', 'folHlink:954F72'];
  const font = '<a:latin typeface="맑은 고딕"/><a:ea typeface="맑은 고딕"/><a:cs typeface=""/>';
  const theme = `<a:theme xmlns:a="${DRAWING}/main" name="시험"><a:themeElements><a:clrScheme name="시험">${TONES.map((one) => one.split(':')).map(([name, tone]) => `<a:${name}><a:srgbClr val="${tone}"/></a:${name}>`).join('')}</a:clrScheme>`
    + `<a:fontScheme name="시험"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="시험"><a:fillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:fillStyleLst>`
    + `<a:lnStyleLst>${'<a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst>`
    + `<a:bgFillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
  const tones = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
  const noted = slides.some(({ notes }) => notes);
  const parts: Record<string, Part> = {
    'ppt/presentation.xml': {
      type: 'presentationml.presentation.main',
      text: `<p:presentation ${names}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdM"/></p:sldMasterIdLst>${noted ? '<p:notesMasterIdLst><p:notesMasterId r:id="rIdN"/></p:notesMasterIdLst>' : ''}<p:sldIdLst>${
        slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${SLIDE.width * PIXEL}" cy="${SLIDE.height * PIXEL}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
      links: [
        ['rIdM', 'slideMaster', 'slideMasters/slideMaster1.xml'], ...(noted ? [['rIdN', 'notesMaster', 'notesMasters/notesMaster1.xml'] as [string, string, string]] : []), ['rIdT', 'theme', 'theme/theme1.xml'],
        ...slides.map((_, i): [string, string, string] => [`rId${i + 1}`, 'slide', `slides/slide${i + 1}.xml`]),
      ],
    },
    'ppt/slideMasters/slideMaster1.xml': {
      type: 'presentationml.slideMaster', links: [['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml']],
      text: `<p:sldMaster ${names}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${tree('')}</p:cSld>${tones}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    },
    'ppt/slideLayouts/slideLayout1.xml': {
      type: 'presentationml.slideLayout', links: [['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']],
      text: `<p:sldLayout ${names} type="obj"><p:cSld name="제목 및 내용">${tree('')}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    },
    'ppt/theme/theme1.xml': { type: 'theme', text: theme },
  };
  if (noted) {
    parts['ppt/notesMasters/notesMaster1.xml'] = { type: 'presentationml.notesMaster', links: [['rId1', 'theme', '../theme/theme2.xml']], text: `<p:notesMaster ${names}><p:cSld>${tree('')}</p:cSld>${tones}</p:notesMaster>` };
    parts['ppt/theme/theme2.xml'] = { type: 'theme', text: theme };
  }
  slides.forEach(({ title, lines, table, picture, notes, hidden, back }, i) => {
    const links: Part['links'] = [['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']];
    let inside = shape(2, '제목', [80, 40, 1120, 110], typed([title], 40, ' b="1"'), 'title');
    if (lines) inside += shape(3, '내용', [80, 180, table ? 520 : 1120, 460], typed(lines, 24), 'body');
    if (table) {
      const [wide, tall] = [560 / table[0]!.length, 60];
      inside += `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="표"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${place('p:xfrm', 640, 190, 560, tall * table.length)}`
        + `<a:graphic><a:graphicData uri="${DRAWING}/table"><a:tbl><a:tblPr/><a:tblGrid>${table[0]!.map(() => `<a:gridCol w="${wide * PIXEL}"/>`).join('')}</a:tblGrid>${
          table.map((row) => `<a:tr h="${tall * PIXEL}">${row.map((text) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${typed([text], 20)}</a:txBody><a:tcPr>${
            ['L', 'R', 'T', 'B'].map((side) => `<a:ln${side} w="12700"><a:solidFill><a:srgbClr val="7F7F7F"/></a:solidFill></a:ln${side}>`).join('')}</a:tcPr></a:tc>`).join('')}</a:tr>`).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
    }
    if (picture) {
      parts[`ppt/media/image${i + 1}.png`] = { text: picture.file };
      links.push(['rIdP', 'image', `../media/image${i + 1}.png`]);
      inside += '<p:pic><p:nvPicPr><p:cNvPr id="5" name="그림"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdP"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
        + `<p:spPr>${place('a:xfrm', picture.x, picture.y, picture.width, picture.height)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    }
    if (notes) {
      links.push(['rIdN', 'notesSlide', `../notesSlides/notesSlide${i + 1}.xml`]);
      parts[`ppt/notesSlides/notesSlide${i + 1}.xml`] = {
        type: 'presentationml.notesSlide', links: [['rId1', 'notesMaster', '../notesMasters/notesMaster1.xml'], ['rId2', 'slide', `../slides/slide${i + 1}.xml`]],
        text: `<p:notes ${names}><p:cSld>${tree(shape(2, '노트', [50, 500, 600, 400], typed([notes], 12), 'body'))}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`,
      };
    }
    parts[`ppt/slides/slide${i + 1}.xml`] = {
      type: 'presentationml.slide', links,
      text: `<p:sld ${names}${hidden ? ' show="0"' : ''}><p:cSld>${back ? `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${back}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` : ''}${tree(inside)}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
    };
  });
  return office(parts);
}

// ── 한글 ──────────────────────────────────────────────────────

/** 문단 하나나 표나 그림. 문단에는 각주를 달 수 있다. */
type HangulBlock = string | { text: string; note: string } | { rows: string[][] } | { picture: Buffer; width: number; height: number };
/** 화면의 1픽셀을 한글의 길이 단위로 */
const HANGUL_PIXEL = 75;

interface HangulOptions {
  as?: 'hwp' | 'hwpx';
  header?: string;
  password?: string;
}

let ready = false;
/** 엔진으로 한글 문서를 만든다. `pages`는 쪽마다 넣을 것이다. */
export function hangul(pages: HangulBlock[][], { as = 'hwp', header, password }: HangulOptions = {}): Buffer {
  if (!ready) {
    // 엔진은 글자의 너비를 바깥에 물어본다. 시험에 쓸 문서에서는 어림이면 된다.
    Object.assign(globalThis, {
      measureTextWidth: (font: string, text: string) => Array.from(text).length * (Number(/([\d.]+)px/.exec(font)?.[1]) || 13) * 0.9,
    });
    initSync({ module: readFileSync(createRequire(import.meta.url).resolve('@rhwp/core/rhwp_bg.wasm')) });
    ready = true;
  }
  const doc = HwpDocument.createEmpty();
  doc.createBlankDocument();
  const made = (answer: string) => JSON.parse(answer) as { paraIdx: number; controlIdx: number };
  /** 지금 쓰고 있는 문단과, 그 문단의 끝 */
  let [at, end] = [0, 0];
  pages.forEach((blocks, page) => blocks.forEach((block, i) => {
    if (i) at = made(doc.splitParagraph(0, at, end)).paraIdx;
    else if (page) at = made(doc.insertPageBreak(0, at, end)).paraIdx;
    // 표와 그림은 글자처럼 놓고, 글자 하나로 센다.
    end = 1;
    if (typeof block === 'object' && 'picture' in block) {
      const [width, height] = [block.width * HANGUL_PIXEL, block.height * HANGUL_PIXEL];
      doc.insertPictureEx(JSON.stringify({ sectionIdx: 0, paraIdx: at, charOffset: 0, width, height, naturalWidthPx: block.width, naturalHeightPx: block.height, extension: 'png' }), block.picture);
      return;
    }
    if (typeof block === 'object' && 'rows' in block) {
      const { rows } = block;
      const table = made(doc.createTableEx(JSON.stringify({ sectionIdx: 0, paraIdx: at, charOffset: 0, rowCount: rows.length, colCount: rows[0]!.length, treatAsChar: true })));
      rows.flat().forEach((text, cell) => doc.insertTextInCell(0, at, table.controlIdx, cell, 0, 0, text));
      return;
    }
    const { text, note } = typeof block === 'string' ? { text: block, note: null } : block;
    doc.insertText(0, at, 0, text);
    end = text.length;
    // 각주의 번호는 본문에서도 각주에서도 글자 하나로 센다.
    if (note !== null) doc.insertTextInFootnote(0, at, made(doc.insertFootnote(0, at, end++)).controlIdx, 0, 1, note);
  }));
  if (header) {
    doc.createHeaderFooter(0, true, 0);
    doc.insertTextInHeaderFooter(0, true, 0, 0, 0, header);
  }
  const file = Buffer.from(as === 'hwp'
    ? password ? doc.exportHwpWithPassword(password) : doc.exportHwp()
    : password ? doc.exportHwpxWithPassword(password) : doc.exportHwpx());
  doc.free();
  return file;
}
