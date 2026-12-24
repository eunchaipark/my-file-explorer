import { HighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { Compartment, EditorState, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, lineNumbers, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { useEffect, useRef, useState } from 'react';
import type { Encoding } from '../../bindings/core';
import { copyText } from '../../actions';
import { fileSize } from '../../lib/format';
import { host, nextId } from '../../lib/host';
import { isProse } from '../../lib/preview';
import { firstFrom, fold, forms, occurrences } from '../../lib/search';
import { placeIn, useAsViewer } from '../../state/preview';
import { EncodingFact, Fact, Facts } from './Facts';
import type { ViewerProps } from './viewer';

/** 색을 늘리지 않고 굵기와 회색의 짙고 옅음으로만 가른다. */
export const CODE_STYLE = HighlightStyle.define([
  { tag: [tags.comment, tags.docComment, tags.meta, tags.processingInstruction], class: 'code-quiet' },
  { tag: [tags.string, tags.regexp, tags.attributeValue, tags.url, tags.link], class: 'code-soft' },
  { tag: [tags.keyword, tags.definitionKeyword, tags.modifier, tags.tagName, tags.heading, tags.strong], class: 'code-strong' },
  { tag: [tags.definition(tags.variableName), tags.function(tags.variableName), tags.typeName, tags.className, tags.propertyName], class: 'code-name' },
  { tag: [tags.strikethrough], class: 'code-struck' },
]);

// ── 찾은 곳 ───────────────────────────────────────────────────

interface Hit {
  from: number;
  to: number;
}
interface Hits {
  list: Hit[];
  now: number;
}

const NONE: Hits = { list: [], now: 0 };
const setHits = StateEffect.define<Hits>();
const hitsField = StateField.define<Hits>({
  create: () => NONE,
  update: (hits, change) => change.effects.find((effect) => effect.is(setHits))?.value ?? hits,
});

const FOUND = Decoration.mark({ class: 'hit' });
const FOUND_NOW = Decoration.mark({ class: 'hit hit-now' });

/** 많이 찾아도 느려지지 않게 화면에 있는 것만 칠한다. */
const paintHits = ViewPlugin.fromClass(class {
  painted: DecorationSet;
  constructor(view: EditorView) {
    this.painted = this.paint(view);
  }
  update(update: ViewUpdate) {
    if (update.viewportChanged || update.docChanged || update.state.field(hitsField) !== update.startState.field(hitsField)) this.painted = this.paint(update.view);
  }
  paint(view: EditorView): DecorationSet {
    const { list, now } = view.state.field(hitsField);
    const marks = [];
    for (const { from, to } of view.visibleRanges) {
      for (let i = firstFrom(list.length, from, (at) => list[at]!.to); i < list.length && list[i]!.from < to; i++) {
        marks.push((i === now ? FOUND_NOW : FOUND).range(list[i]!.from, list[i]!.to));
      }
    }
    return Decoration.set(marks);
  }
}, { decorations: (plugin) => plugin.painted });

// ── 읽기 ──────────────────────────────────────────────────────

/** 찾거나 모두 고를 때 끝까지 읽는 한도. 이보다 큰 글은 여기까지만 찾는다. */
const MOST = 200 * 1024 * 1024;
const SIZES = [10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32];
/** 글자 크기는 다음에 볼 때도 그대로다. */
let size = 13;

/** 파일에 적힌 글자 그대로. 줄 번호를 함께 보이고, 큰 파일은 스크롤하는 만큼 이어서 읽는다. */
export function Source({ entry, on, onReady, onTrouble }: ViewerProps) {
  const { path, name } = entry;
  const [place] = useState(() => placeIn<{ encoding: Encoding; wraps: boolean; top: number }>(path));
  const box = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const [wanted, setWanted] = useState(place.encoding ?? null);
  const [wraps, setWraps] = useState(place.wraps ?? isProse(name));
  const [parts] = useState({ wrap: new Compartment(), language: new Compartment() });
  /** 어디까지 읽었는지. 끝까지 읽었으면 `next`가 없다. */
  const [read, setRead] = useState<{ encoding: Encoding; next: number | null } | null>(null);
  const reading = useRef<{ next: number | null; encoding: Encoding; busy: Promise<void> | null }>(null);
  const callbacks = useRef({ onReady, onTrouble });
  callbacks.current = { onReady, onTrouble };

  /** 다음 부분을 이어 붙인다. 이미 읽는 중이면 그것을 기다린다. */
  const more = () => {
    const now = reading.current;
    if (!now || now.next === null) return Promise.resolve();
    now.busy ??= host.previewText(nextId(), path, now.encoding, now.next).then((part) => {
      if (reading.current !== now) return;
      const { state } = editor.current!;
      now.next = part.next;
      editor.current!.dispatch({ changes: { from: state.doc.length, insert: state.toText(part.text) } });
      setRead({ encoding: now.encoding, next: part.next });
    }).catch((error) => {
      if (reading.current === now) callbacks.current.onTrouble(error);
    }).finally(() => (now.busy = null));
    return now.busy;
  };
  const latestMore = useRef(more);
  latestMore.current = more;

  useEffect(() => {
    const id = nextId();
    let live = true;
    const open = async () => {
      const part = await host.previewText(id, path, wanted, 0);
      if (!live) return;
      const now = (reading.current = { next: part.next, encoding: part.encoding, busy: null });
      const near: Extension = EditorView.updateListener.of(({ view, viewportChanged }) => {
        if (viewportChanged && view.viewport.to > view.state.doc.length - 50_000) void latestMore.current();
      });
      const state = EditorState.create({
        doc: part.text,
        extensions: [
          EditorState.readOnly.of(true), EditorView.editable.of(false),
          EditorView.contentAttributes.of({ tabindex: '-1', 'aria-label': name }),
          lineNumbers(), syntaxHighlighting(CODE_STYLE), hitsField, paintHits, near,
          parts.wrap.of(wraps ? EditorView.lineWrapping : []), parts.language.of([]),
        ],
      });
      // 보던 줄이 다음 부분에 있으면 거기까지 이어서 읽는다.
      const top = place.top ?? 0;
      editor.current?.destroy();
      const view = (editor.current = new EditorView({ state, parent: box.current! }));
      setRead({ encoding: part.encoding, next: part.next });
      while (live && now.next !== null && view.state.doc.length < top) await more();
      if (!live) return;
      if (top) view.dispatch({ effects: EditorView.scrollIntoView(Math.min(top, view.state.doc.length), { y: 'start', yMargin: 0 }) });
      view.scrollDOM.addEventListener('scroll', () => {
        place.top = view.lineBlockAtHeight(view.scrollDOM.scrollTop).from;
      }, { passive: true });
      void LanguageDescription.matchFilename(languages, name)?.load().then(
        (language) => editor.current === view && view.dispatch({ effects: parts.language.reconfigure(language) }), () => {},
      );
      view.requestMeasure({ read: () => {}, write: () => live && callbacks.current.onReady() });
    };
    open().catch((error) => live && callbacks.current.onTrouble(error));
    return () => {
      live = false;
      host.cancel(id);
    };
  }, [wanted]);
  useEffect(() => () => {
    search.current.stopped = true;
    reading.current = null;
    editor.current?.destroy();
    editor.current = null;
  }, []);

  const wrap = (next: boolean) => {
    place.wraps = next;
    setWraps(next);
    editor.current?.dispatch({ effects: parts.wrap.reconfigure(next ? EditorView.lineWrapping : []) });
  };
  const zoom = (by: 1 | -1 | 0) => {
    size = by ? SIZES[Math.min(Math.max(SIZES.indexOf(size) + by, 0), SIZES.length - 1)]! : 13;
    box.current!.style.setProperty('--code', `${size / 10}rem`);
    editor.current?.requestMeasure();
  };

  /** 이어서 읽을 것이 더 있는지 */
  const isMore = () => reading.current?.next != null && reading.current.next < MOST;
  const show = (view: EditorView, hits: Hits) => {
    const hit = hits.list[hits.now];
    view.dispatch({ effects: [setHits.of(hits), ...(hit ? [EditorView.scrollIntoView(hit.from, { y: 'center' })] : [])] });
  };

  /** 찾던 것이 바뀌면 앞의 것을 멈춘다. */
  const search = useRef({ stopped: false });
  const find = async (view: EditorView, text: string, found: (hits: { count: number; at: number }) => void) => {
    const run = (search.current = { stopped: false });
    const before = view.state.field(hitsField);
    const start = before.list[before.now]?.from ?? place.top ?? 0;
    const words = forms(text);
    const list: Hit[] = [];
    for (let line = 1, shown = false; ; ) {
      const { doc } = view.state;
      let at = line > doc.lines ? doc.length : doc.line(line).from;
      let begun = performance.now();
      // 이어서 읽을 것이 있으면 마지막 줄은 빈 줄이고, 다음 부분이 거기에 붙는다.
      for (const letters of doc.iterLines(line, doc.lines + (isMore() ? 0 : 1))) {
        const folded = fold(letters);
        const hits = words.flatMap((word) => occurrences(folded, word).map((from) => ({ from: at + from, to: at + from + word.length })));
        if (words.length > 1) hits.sort((a, b) => a.from - b.from);
        for (const hit of hits) list.push(hit);
        at += letters.length + 1;
        line += 1;
        // 화면이 멈추지 않게 나누어 찾는다.
        if (line % 2000 === 0 && performance.now() - begun > 12) {
          await new Promise((done) => setTimeout(done));
          if (run.stopped) return;
          begun = performance.now();
        }
      }
      const first = firstFrom(list.length, start, (index) => list[index]!.from);
      const now = shown ? view.state.field(hitsField).now : first < list.length ? first : 0;
      if (shown || !list.length) view.dispatch({ effects: setHits.of({ list, now }) });
      else show(view, { list, now });
      shown ||= list.length > 0;
      found({ count: list.length, at: now });
      if (!isMore()) return;
      await more();
      if (run.stopped) return;
    }
  };

  const spin = useRef(0);
  useAsViewer(on && read !== null, {
    scroller: () => editor.current?.scrollDOM ?? null,
    zoom,
    wheel: (event) => {
      spin.current += event.deltaY * (event.deltaMode ? 40 : 1);
      if (Math.abs(spin.current) < 50) return;
      zoom(spin.current < 0 ? 1 : -1);
      spin.current = 0;
    },
    finder: {
      label: '파일에서 찾기',
      find: (text, found) => {
        search.current.stopped = true;
        if (editor.current) void find(editor.current, text, found);
      },
      show: (at) => editor.current && show(editor.current, { ...editor.current.state.field(hitsField), now: at }),
      clear: () => {
        search.current.stopped = true;
        editor.current?.dispatch({ effects: setHits.of(NONE) });
      },
    },
    copy: () => {
      const { state } = editor.current!;
      const { from, to } = state.selection.main;
      return from === to ? null : () => void copyText(state.sliceDoc(from, to), '복사했습니다');
    },
    selectAll: async () => {
      while (isMore()) await more();
      const view = editor.current;
      view?.focus();
      view?.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
    },
  });

  return (
    <>
      <Facts>
        {read && <EncodingFact value={read.encoding} onChange={(encoding) => setWanted((place.encoding = encoding))} />}
        <Fact label={wraps ? '줄 바꿈' : '줄 바꿈 없음'} tip="창보다 긴 줄을 다음 줄로 넘길지" run={() => wrap(!wraps)} />
        {read && read.next !== null && <span className="cut">{`${fileSize(entry.size)} 가운데 ${fileSize(read.next)}까지 읽었습니다`}</span>}
      </Facts>
      <div ref={box} className="source" style={{ '--code': `${size / 10}rem` } as React.CSSProperties} />
      {read && entry.size === 0 && <div className="empty"><p>빈 파일입니다</p></div>}
    </>
  );
}
