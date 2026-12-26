/** 겹치거나 말줄임표 없이 잘린 글자, 창을 벗어나거나 찌그러진 버튼을 찾는다. 페이지 안에서 돈다. */

export function findProblems(): string[] {
  type Box = { left: number; top: number; right: number; bottom: number };
  const problems: string[] = [];
  const nameOf = (element: Element) => {
    const text = (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().replace(/\s+/g, ' ');
    const cls = typeof element.className === 'string' ? element.className.trim().split(' ')[0] : '';
    return `<${element.tagName.toLowerCase()}${cls ? `.${cls}` : ''}> “${[...text].slice(0, 24).join('')}”`;
  };
  const cut = (a: Box, b: Box): Box => ({
    left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom),
  });
  const real = (box: Box) => box.right - box.left > 0.5 && box.bottom - box.top > 0.5;
  /** 위에 떠서 뒤를 가리는 것이 정상인 부분 */
  const LAYERS = '.menu, .dialog, .jump, .dock, .tip, .drag-label, .suggest, .toolbar, .survey, .columns, .slab, .split-zone, .rename-note, .scrim, .preview, .sheet-head, .sheet-number, .seek, .tidy-heard, .tidy-title, .tidy-field > small';
  const layerOf = (element: Element) => element.closest(LAYERS);
  /** 옆으로도 스크롤하는 것이 정상인 곳 */
  const SIDEWAYS = '.tabs, .steps, [data-mode="list"] .scroller, .preview :is(.sheet, .cm-scroller, .picture, .paper-room, .doc-table, pre, .book-tabs, .cells *)';
  const window_: Box = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  /** 입력 칸은 글자가 놓이는 안쪽만 본다. 비워 둔 왼쪽에는 돋보기 같은 그림이 들어간다. */
  const boxOf = (element: Element): Box => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    if (!element.matches('input')) return { left, top, right, bottom };
    const style = getComputedStyle(element);
    const edge = (border: string, padding: string) => Number.parseFloat(border) + Number.parseFloat(padding);
    return {
      left: left + edge(style.borderLeftWidth, style.paddingLeft), top: top + edge(style.borderTopWidth, style.paddingTop),
      right: right - edge(style.borderRightWidth, style.paddingRight), bottom: bottom - edge(style.borderBottomWidth, style.paddingBottom),
    };
  };

  /** 트리에서 스크롤하는 동안 위에 붙어 있는 폴더의 줄. 바탕이 있어서, 밑으로 지나가는 줄을 가린다. */
  const pins = [...document.querySelectorAll('.strip[data-pin]')].filter((strip) => {
    const clear = /, 0\)$|transparent/.test(getComputedStyle(strip).backgroundColor);
    return !clear && strip.getBoundingClientRect().top > strip.parentElement!.getBoundingClientRect().top + 0.5;
  });
  const heightOf = (strip: Element) => Number(getComputedStyle(strip).zIndex) || 0;

  /** 조상이 잘라 낸 다음에 실제로 보이는 부분. 가로로 말없이 잘렸으면 알린다. */
  const visible = (element: Element, box: Box, report: boolean): Box | null => {
    let shown = cut(box, window_);
    for (let at: Element | null = element; at && at !== document.body; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.visibility === 'hidden' || Number(style.opacity) < 0.05) return null;
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const outer = at.getBoundingClientRect();
      const inner = { left: outer.left + at.clientLeft, top: outer.top + at.clientTop, right: outer.left + at.clientLeft + at.clientWidth, bottom: outer.top + at.clientTop + at.clientHeight };
      const scrolls = style.overflowX === 'auto' || style.overflowX === 'scroll';
      const dots = style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none';
      if (report && !scrolls && !dots && box.right - 1.5 > inner.right && shown.right > inner.right && at.clientWidth > 0) {
        problems.push(`말없이 잘림: ${nameOf(element)} · ${Math.round(box.right - inner.right)}px`);
        report = false;
      }
      if (dots) {
        // 말줄임표가 있으면 그 안쪽까지만 보인다.
        box = cut(box, inner);
        report = false;
      }
      shown = cut(shown, inner);
      if (!real(shown)) return null;
    }
    const strip = element.closest('.strip');
    for (const pin of pins) {
      if (!strip || pin === strip || pin.closest('.list') !== strip.closest('.list') || heightOf(pin) <= heightOf(strip)) continue;
      shown.top = Math.max(shown.top, pin.getBoundingClientRect().bottom);
      if (!real(shown)) return null;
    }
    return shown;
  };

  /** 테두리나 바탕이 있는 카드와 버튼 밖으로 나간 글자. 스크롤 영역 안이라 잘리지 않은 것도 찾는다. */
  const spills = (element: Element, box: Box) => {
    for (let at: Element | null = element; at && at !== document.body; at = at.parentElement) {
      if (at.matches(SIDEWAYS)) return;
      const style = getComputedStyle(at);
      const outer = at.getBoundingClientRect();
      if (style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none') box = cut(box, outer);
      // 위아래로 스크롤하는 곳에서는 아래로 넘친 것이 당연하다.
      const bottom = /auto|scroll/.test(style.overflowY) ? Infinity : outer.bottom;
      const edged = Number.parseFloat(style.borderTopWidth) > 0 || !/, 0\)$|transparent/.test(style.backgroundColor);
      if (edged && Number.parseFloat(style.borderTopLeftRadius) > 0 && (box.right > outer.right + 1 || box.left < outer.left - 1 || box.bottom > bottom + 1.5)) {
        const by = Math.max(box.right - outer.right, outer.left - box.left, box.bottom - bottom);
        problems.push(`칸 밖으로 넘침: ${nameOf(element)} ← <.${at.className}> · ${Math.round(by)}px`);
        return;
      }
      if (style.position === 'absolute' || style.position === 'fixed' || style.overflowY !== 'visible') return;
    }
  };

  const items: { element: Element; box: Box; layer: Element | null }[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node.parentElement!;
    // PDF의 글은 그림 위에 투명하게 덮여 있고, 작은 미리보기는 글이 아니라 모양을 보는 그림이다.
    if (!node.textContent!.trim() || element.closest('script, style, [aria-hidden="true"], .skeleton, .textLayer, .shot')) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      // 줄 사이의 빈 곳은 빼고 글자가 있는 높이만 본다.
      const trim = Math.max(0, (rect.height - Number.parseFloat(getComputedStyle(element).fontSize)) / 2);
      const box = visible(element, { left: rect.left, right: rect.right, top: rect.top + trim, bottom: rect.bottom - trim }, true);
      if (!box) continue;
      items.push({ element, box, layer: layerOf(element) });
      spills(element, { left: rect.left, right: rect.right, top: rect.top + trim, bottom: rect.bottom - trim });
    }
  }
  for (const element of document.querySelectorAll('body *')) {
    const style = getComputedStyle(element);
    if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && element.scrollWidth > element.clientWidth + 1 && !element.matches(SIDEWAYS)) {
      problems.push(`가로 스크롤이 생김: ${nameOf(element)} · ${element.scrollWidth - element.clientWidth}px`);
    }
  }
  for (const icon of document.querySelectorAll('svg, img, input, .bar, .check')) {
    // 시트에서 고른 칸의 테두리는 시트를 다 덮는 그림이다.
    if (icon.closest('[aria-hidden="true"].skeleton, .cells')) continue;
    const box = visible(icon, boxOf(icon), false);
    if (box && !icon.matches('.typed')) items.push({ element: icon, box, layer: layerOf(icon) });
    const { width, height } = icon.getBoundingClientRect();
    // 작은 미리보기의 그림은 일부러 줄인 것이라 가로와 세로가 같은지만 본다.
    const wanted = icon.closest('.shot') ? [width, width] : [Number(icon.getAttribute('width')), Number(icon.getAttribute('height'))];
    if (box && icon.matches('svg') && (Math.abs(width - wanted[0]!) > 0.5 || Math.abs(height - wanted[1]!) > 0.5)) {
      problems.push(`찌그러진 아이콘: ${nameOf(icon.closest('button') ?? icon.parentElement!)} ${width.toFixed(1)}×${height.toFixed(1)}`);
    }
  }
  for (const button of document.querySelectorAll('button, [role="menuitem"], .tab, .field')) {
    const box = button.getBoundingClientRect();
    if (!box.width || button.closest('.sidebar, .scroller, .dialog-body, .tabs, .home, .menu, .picker-list, .sheet, .thumbs-list, .book-tabs')) continue;
    if (!visible(button, box, false)) continue;
    // 오른쪽 패널은 다 들어가지 않으면 위아래로 스크롤한다.
    const bottom = button.closest('.panel') ? 0 : box.bottom;
    if (box.right > innerWidth + 0.5 || box.left < -0.5 || bottom > innerHeight + 0.5) problems.push(`창을 벗어남: ${nameOf(button)}`);
  }

  items.sort((a, b) => a.box.left - b.box.left);
  for (let i = 0; i < items.length; i++) {
    const a = items[i]!;
    for (let j = i + 1; j < items.length && items[j]!.box.left < a.box.right - 1; j++) {
      const b = items[j]!;
      if (a.layer !== b.layer || a.element === b.element || a.element.contains(b.element) || b.element.contains(a.element)) continue;
      const both = cut(a.box, b.box);
      if (both.right - both.left <= 1 || both.bottom - both.top <= 1) continue;
      // 펼치기 화살표는 마우스를 올렸을 때만 아이콘 자리에 나온다. 축소판은 종류 아이콘이 있던 자리에 나오고, 그 귀퉁이에 작은 아이콘이 붙는다.
      const shared = a.element.closest('.side-icon, .pic');
      if (shared && shared === b.element.closest('.side-icon, .pic')) continue;
      problems.push(`겹침: ${nameOf(a.element)} ↔ ${nameOf(b.element)} · ${Math.round(both.right - both.left)}×${Math.round(both.bottom - both.top)}px`);
    }
  }
  // 창 버튼과 탭 줄처럼 옆으로 나란한 버튼끼리도 겹치지 않는지 본다.
  if (document.documentElement.scrollWidth > innerWidth) problems.push('창에 가로 스크롤이 생김');
  return [...new Set(problems)];
}
