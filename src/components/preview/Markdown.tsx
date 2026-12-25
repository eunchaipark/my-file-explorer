import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { highlightCode } from '@lezer/highlight';
import { Copy, ExternalLink, FolderOpen } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Encoding } from '../../bindings/core';
import { copyText, revealIn } from '../../actions';
import { host, nextId } from '../../lib/host';
import { picturesBeside, render } from '../../lib/markdown';
import { menu } from '../../lib/menu';
import { still } from '../../lib/motion';
import { parentOf, resolveRelative } from '../../lib/paths';
import { placeIn } from '../../state/preview';
import { activePane } from '../../state/tabs';
import { openMenu, report } from '../../state/ui';
import { EncodingFact, Facts, TwoViews } from './Facts';
import { useReading } from './reading';
import { CODE_STYLE, Source } from './Source';
import type { ViewerProps } from './viewer';

/** 이보다 긴 문서는 여기까지만 꾸며서 보여 준다. 나머지는 원문에서 본다. */
const MOST = 8 * 1024 * 1024;

interface Place {
  raw: boolean;
  encoding: Encoding;
  /** 문서 전체에서 어디쯤인지. 0부터 1까지 */
  at: number;
}

export default function Markdown({ entry, ...rest }: ViewerProps) {
  const [place] = useState(() => placeIn<Place>(entry.path));
  const [view, setView] = useState(place.raw ? 'raw' : 'document');
  return (
    <TwoViews
      {...rest} value={view}
      onChange={(next) => {
        place.raw = next === 'raw';
        setView(next);
      }}
      views={[
        { value: 'document', label: '문서', show: (props) => <Rendered entry={entry} {...props} /> },
        { value: 'raw', label: '원문', show: (props) => <Source entry={entry} {...props} /> },
      ]}
    />
  );
}

function Rendered({ entry, on, onReady, onTrouble }: ViewerProps) {
  const { path } = entry;
  const folder = parentOf(path) ?? path;
  const [place] = useState(() => placeIn<Place>(path));
  const [wanted, setWanted] = useState(place.encoding ?? null);
  const [read, setRead] = useState<{ encoding: Encoding; whole: boolean } | null>(null);
  const { box, page, zoom, onScroll } = useReading(on, read !== null, place);

  useEffect(() => {
    const id = nextId();
    let live = true;
    const open = async () => {
      const first = await host.previewText(id, path, wanted, 0);
      let { text, next } = first;
      while (live && next !== null && next < MOST) {
        const part = await host.previewText(id, path, first.encoding, next);
        text += part.text;
        next = part.next;
      }
      if (!live) return;
      page.current!.replaceChildren(render(text, picturesBeside(folder)));
      setRead({ encoding: first.encoding, whole: next === null });
      box.current!.scrollTop = (place.at ?? 0) * box.current!.scrollHeight;
      onReady();
      void paintCode(page.current!);
    };
    open().catch((error) => live && onTrouble(error));
    return () => {
      live = false;
      host.cancel(id);
    };
  }, [wanted]);

  const link = (target: Element, at: { x: number; y: number }) => {
    const href = target.closest<HTMLElement>('[data-href]')?.dataset.href;
    if (href === undefined) return false;
    if (href.startsWith('#')) {
      let slug = href.slice(1);
      try {
        slug = decodeURIComponent(slug);
      } catch { /* 적힌 그대로 찾는다. */ }
      [...page.current!.querySelectorAll<HTMLElement>('[data-slug]')].find((title) => title.dataset.slug === slug.toLowerCase())
        ?.scrollIntoView({ behavior: still() ? 'instant' : 'smooth' });
      return true;
    }
    const web = /^https?:/i.test(href);
    const file = resolveRelative(folder, href);
    openMenu(at, menu(
      web && { label: '브라우저로 열기', icon: ExternalLink, run: () => void host.openWebsite(href).catch(report) },
      file !== null && { label: '파일이 있는 폴더 열기', icon: FolderOpen, run: () => void revealIn(activePane().id, file) },
      { label: '주소 복사', icon: Copy, run: () => void copyText(file ?? href.replace(/^mailto:/i, ''), '주소를 복사했습니다') },
    ));
    return true;
  };

  return (
    <>
      <Facts>
        {read && <EncodingFact value={read.encoding} onChange={(encoding) => setWanted((place.encoding = encoding))} />}
        {read && !read.whole && <span className="cut">긴 문서라 앞부분만 보입니다. 전체는 원문에서 볼 수 있습니다</span>}
      </Facts>
      <div
        ref={box} className="doc" onScroll={onScroll}
        onClick={(event) => {
          if (link(event.target as Element, { x: event.clientX, y: event.clientY })) event.preventDefault();
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.target as Element).matches('[data-href]')) return;
          const { left, bottom } = (event.target as Element).getBoundingClientRect();
          link(event.target as Element, { x: left, y: bottom });
          event.stopPropagation();
        }}
      >
        <article ref={page} style={{ zoom }} />
      </div>
      {read && entry.size === 0 && <div className="empty"><p>빈 파일입니다</p></div>}
    </>
  );
}

/** 문서에 든 코드도 코드 파일을 볼 때와 같은 모양으로 칠한다. */
async function paintCode(page: Element) {
  for (const code of page.querySelectorAll<HTMLElement>('code[data-language]')) {
    const found = code.dataset.language && LanguageDescription.matchLanguageName(languages, code.dataset.language, false);
    if (!found) continue;
    try {
      const { language } = await found.load();
      if (!code.isConnected) return;
      const text = code.textContent;
      const painted = document.createDocumentFragment();
      highlightCode(text, language.parser.parse(text), CODE_STYLE, (part, classes) => {
        if (!classes) return painted.append(part);
        painted.append(Object.assign(document.createElement('span'), { className: classes, textContent: part }));
      }, () => painted.append('\n'));
      code.replaceChildren(painted);
    } catch { /* 칠하지 못해도 읽을 수는 있다. */ }
  }
}
