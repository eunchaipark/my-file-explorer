/** 마크다운을 보여 줄 HTML로 바꾼다. 문서에 든 HTML은 안전한 것만 남긴다. */

import DOMPurify, { type Config } from 'dompurify';
import MarkdownIt from 'markdown-it';
import { previewUrl } from './host';
import { resolveRelative } from './paths';
import { viewerOf } from './preview';

const parser = new MarkdownIt({ html: true, linkify: true });
// 표의 칸은 왼쪽과 오른쪽 가운데 어디에 맞출지를 `style`로 적는데, `style`은 남기지 않는다.
parser.core.ruler.push('align', ({ tokens }) => {
  for (const token of tokens) {
    const [, align] = /^text-align:(\w+)$/.exec(String(token.attrGet('style'))) ?? [];
    if (align) token.attrs = [['align', align]];
  }
});

const CLEAN: Config = {
  ALLOWED_TAGS: [
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'div', 'span', 'center', 'blockquote', 'pre', 'code', 'kbd', 'samp', 'var',
    'a', 'b', 'strong', 'i', 'em', 's', 'strike', 'del', 'ins', 'u', 'mark', 'small', 'sub', 'sup', 'q', 'abbr', 'ruby', 'rt', 'rp',
    'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'img', 'details', 'summary',
  ],
  ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'align', 'width', 'height', 'colspan', 'rowspan', 'start', 'open', 'class'],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
};

const slugOf = (title: string) => title.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

/** 문서가 있는 `folder`에서 찾은 그림의 주소. 다른 곳에 있는 것은 불러오지 않는다. */
export const picturesBeside = (folder: string) => (src: string) => {
  if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml|bmp|avif)[;,]/i.test(src)) return src;
  const path = resolveRelative(folder, src);
  return path && viewerOf(path) === 'picture' ? previewUrl(path) : null;
};

/**
 * 문서에 적힌 그림은 `pictureOf`가 돌려준 주소로 바꾸고, null이면 설명 글로 대신한다.
 * 링크는 누르면 바로 가지 않도록 주소만 적어 둔다.
 */
export function render(source: string, pictureOf: (src: string) => string | null): DocumentFragment {
  // 맨 위의 `---` 사이에는 제목이나 날짜 같은 정보가 적혀 있다.
  const [front, info] = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(source) ?? ['', ''];
  const html = parser.render(source.slice(front.length));

  // 이 문서는 화면에 붙어 있지 않아서, 고치는 동안에는 아무것도 불러오지 않는다.
  const { body } = new DOMParser().parseFromString(DOMPurify.sanitize(html, CLEAN), 'text/html');
  for (const image of body.querySelectorAll('img')) {
    const src = pictureOf(image.getAttribute('src') ?? '');
    if (src === null) {
      const note = body.ownerDocument.createElement('span');
      note.className = 'doc-missing';
      note.textContent = image.alt || '그림';
      image.replaceWith(note);
    } else {
      image.src = src;
      image.draggable = false;
    }
  }
  for (const link of body.querySelectorAll('a')) {
    const href = link.getAttribute('href');
    link.removeAttribute('href');
    if (!href) continue;
    link.dataset.href = href;
    link.dataset.tip = href;
    link.dataset.tipAlways = '';
    link.tabIndex = 0;
    link.setAttribute('role', 'link');
  }
  const seen = new Map<string, number>();
  for (const heading of body.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')) {
    const slug = slugOf(heading.textContent);
    const times = seen.get(slug) ?? 0;
    seen.set(slug, times + 1);
    heading.dataset.slug = times ? `${slug}-${times}` : slug;
  }
  for (const code of body.querySelectorAll<HTMLElement>('pre > code')) {
    code.dataset.language = /(?:^|\s)language-(\S+)/.exec(code.className)?.[1] ?? '';
  }
  // 할 일 목록. `- [x] 장보기`
  for (const item of body.querySelectorAll('li')) {
    const holder = item.firstElementChild?.tagName === 'P' ? item.firstElementChild : item;
    const text = holder.firstChild;
    const box = text?.nodeType === Node.TEXT_NODE ? /^\s*\[([ xX])\]\s+/.exec(text.textContent!) : null;
    if (!box) continue;
    text!.textContent = text!.textContent!.slice(box[0].length);
    const check = body.ownerDocument.createElement('i');
    check.className = 'check';
    check.dataset.state = box[1] === ' ' ? 'unchecked' : 'checked';
    check.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
    holder.prepend(check);
    item.classList.add('doc-task');
  }
  // 넓은 표는 문서가 아니라 표만 옆으로 움직인다.
  for (const table of body.querySelectorAll('table')) {
    const around = body.ownerDocument.createElement('div');
    around.className = 'doc-table';
    table.replaceWith(around);
    around.append(table);
  }
  for (const element of body.querySelectorAll('[class]')) {
    if (!/^(doc-\w+|check)$/.test(element.className)) element.removeAttribute('class');
  }
  if (info) {
    const block = body.ownerDocument.createElement('pre');
    block.className = 'doc-front';
    block.textContent = info;
    body.prepend(block);
  }
  const made = document.createDocumentFragment();
  made.append(...body.childNodes);
  return made;
}
