import { Play } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentType } from 'react';
import type { Entry } from '../../bindings/core';
import type { Leaf } from '../../lib/archive';
import { host, previewUrl } from '../../lib/host';
import { MOVE } from '../../lib/motion';
import { parentOf } from '../../lib/paths';
import { isProse, isTooBig, viewerOf, type ViewerKind } from '../../lib/preview';
import { decodeStart, firstRows } from '../../lib/start';
import { isRemote } from '../../state/core';
import { previewFile } from '../../state/preview';
import { Button, FileIcon } from '../parts';

/** 목록을 지나가기만 하는 파일은 읽지 않는다. */
const RESTS = 120;
/** 앞의 것이 보이는 채로 기다리는 시간. 이보다 늦으면 아이콘을 먼저 보여 준다. */
const PATIENCE = 350;

interface Take {
  id: string;
  entry: Entry;
  look: 'hidden' | 'icon' | 'ready';
  /** 커서 스스로 읽지 않는 것 */
  asks: boolean;
}

/**
 * 오른쪽 패널에 보이는 첫 쪽이나 앞부분. 누르면 크게 본다.
 * 조용히 보여 주는 것이라, 읽지 못하면 까닭을 말하지 않고 아이콘만 둔다.
 */
export function SmallPreview({ entry, shown }: { entry: Entry; shown: boolean }) {
  const id = `${entry.path} ${entry.modified} ${entry.size}`;
  const [takes, setTakes] = useState<Take[]>([]);
  const [wanted, setWanted] = useState<string | null>(null);
  const kind = entry.isDir ? 'none' : viewerOf(entry.name);
  const asks = LARGE.includes(kind) && wanted !== id && isTooBig(kind, entry.size, isRemote(entry.path));

  const top = takes.at(-1);
  useEffect(() => {
    if (!shown || (top?.id === id && top.asks === asks)) return;
    const add = (look: Take['look']) =>
      setTakes((all) => [...all.filter((take) => take.id !== id && take.look !== 'hidden').slice(-1), { id, entry, look, asks }]);
    if (!SHOTS[kind] || asks) return add('icon');
    const begin = setTimeout(() => add('hidden'), RESTS);
    return () => clearTimeout(begin);
  }, [id, shown, asks]);

  const look = (which: string, next: Take['look']) => setTakes((all) => all.map((take) => (take.id === which ? { ...take, look: next } : take)));
  useEffect(() => {
    if (!top) return;
    const waiting = top.look === 'hidden';
    // 바쁜 컴퓨터에서는 다 그렸거나 다른 파일로 넘어간 다음에 울리기도 한다. 그러면 아무것도 바꾸지 않는다.
    const change = (next: (all: Take[]) => Take[]) => setTakes((all) => (all.at(-1) === top ? next(all) : all));
    const timer = waiting
      ? setTimeout(() => change((all) => [...all.slice(0, -1), { ...top, look: 'icon' }]), PATIENCE - RESTS)
      // 다 바뀐 다음에 아래에 깔린 것을 치운다.
      : setTimeout(() => change((all) => all.slice(-1)), MOVE);
    return () => clearTimeout(timer);
  }, [top]);

  return (
    <div className="small">
      {takes.map((take) => {
        const Shot = take.asks ? undefined : SHOTS[viewerOf(take.entry.name)];
        return (
          <div key={take.id} className="small-take" data-look={take.look}>
            {take.look !== 'ready' && <FileIcon entry={take.entry} size={48} />}
            {Shot && !take.entry.isDir && (
              <div className="shot"><Shot entry={take.entry} done={(ok) => look(take.id, ok ? 'ready' : 'icon')} /></div>
            )}
          </div>
        );
      })}
      {!entry.isDir && (
        <button
          type="button" className="small-open" aria-label="크게 보기" data-tip="크게 보기 (Space)"
          onClick={() => previewFile(entry.path)}
        />
      )}
      {asks && <Button onClick={() => setWanted(id)}>미리보기 불러오기</Button>}
    </div>
  );
}

interface ShotProps {
  entry: Entry;
  /** 다 그렸으면 참, 보여 줄 수 없으면 거짓 */
  done: (ok: boolean) => void;
}

const LARGE: ViewerKind[] = ['picture', 'pdf', 'video'];
const SHOTS: Partial<Record<ViewerKind, ComponentType<ShotProps>>> = {
  picture: PictureShot, video: VideoShot, pdf: PdfShot, text: TextShot, markdown: MarkdownShot, table: TableShot, archive: ArchiveShot,
};

/** 처음 한 번 읽는다. 그사이 다른 파일을 골랐으면 버린다. */
function useOnce(work: (stop: AbortSignal) => Promise<boolean>, done: (ok: boolean) => void) {
  useEffect(() => {
    const stop = new AbortController();
    work(stop.signal).then((ok) => stop.signal.aborted || done(ok), () => stop.signal.aborted || done(false));
    return () => stop.abort();
  }, []);
}

const readStart = async (path: string) => decodeStart(new Uint8Array(await host.previewBytes(path, 0, 16 * 1024)));

function PictureShot({ entry, done }: ShotProps) {
  return (
    <img
      className="shot-picture" src={previewUrl(entry.path, entry.modified)} alt="" draggable={false} onError={() => done(false)}
      onLoad={({ currentTarget }) => void currentTarget.decode().then(() => done(true), () => done(false))}
    />
  );
}

function VideoShot({ entry, done }: ShotProps) {
  return (
    <>
      <video
        className="shot-picture" src={previewUrl(entry.path, entry.modified)} preload="metadata" muted playsInline disablePictureInPicture
        onLoadedData={({ currentTarget }) => done(currentTarget.videoWidth > 0)} onError={() => done(false)}
      />
      <span className="shot-play"><Play size={16} strokeWidth={1.5} /></span>
    </>
  );
}

function PdfShot({ entry, done }: ShotProps) {
  const paper = useRef<HTMLDivElement>(null);
  useOnce(async (stop) => {
    const { openPdf } = await import('../../lib/pdf');
    const doc = await openPdf(entry.path, entry.size, stop, () => {});
    try {
      const { width, height } = await doc.size(0);
      const { clientWidth, clientHeight } = paper.current!;
      const scale = Math.min(clientWidth / width, clientHeight / height);
      const canvas = document.createElement('canvas');
      await doc.draw(0, canvas, scale * window.devicePixelRatio, stop);
      Object.assign(canvas.style, { width: `${width * scale}px`, height: `${height * scale}px` });
      paper.current?.replaceChildren(canvas);
      return true;
    } finally {
      doc.close();
    }
  }, done);
  return <div ref={paper} className="shot-paper" />;
}

function TextShot({ entry, done }: ShotProps) {
  const [text, setText] = useState('');
  useOnce(async () => {
    const start = await readStart(entry.path);
    setText((start ?? '').split('\n', 40).join('\n').trimStart());
    return Boolean(start?.trim());
  }, done);
  return <pre className="shot-sheet" data-prose={isProse(entry.name) || undefined}>{text}</pre>;
}

function MarkdownShot({ entry, done }: ShotProps) {
  const article = useRef<HTMLElement>(null);
  useOnce(async () => {
    const [start, { picturesBeside, render }] = await Promise.all([readStart(entry.path), import('../../lib/markdown')]);
    if (!start?.trim()) return false;
    article.current?.replaceChildren(render(start, picturesBeside(parentOf(entry.path) ?? entry.path)));
    return true;
  }, done);
  return <div className="shot-sheet doc"><article ref={article} /></div>;
}

function TableShot({ entry, done }: ShotProps) {
  const [rows, setRows] = useState<string[][]>([]);
  useOnce(async () => {
    const found = firstRows((await readStart(entry.path)) ?? '', entry.name);
    setRows(found);
    return found.length > 0;
  }, done);
  return (
    <div className="shot-sheet shot-table">
      <table><tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody></table>
    </div>
  );
}

function ArchiveShot({ entry, done }: ShotProps) {
  const [leaves, setLeaves] = useState<Leaf[]>([]);
  useOnce(async () => {
    const [{ entries }, { flatten }] = await Promise.all([host.listArchive(entry.path), import('../../lib/archive')]);
    setLeaves(flatten(entries).slice(0, 14));
    return entries.length > 0;
  }, done);
  return (
    <ul className="shot-sheet shot-list">
      {leaves.map(({ name, isDir, depth }, i) => (
        <li key={i} style={{ paddingLeft: Math.min(depth, 4) * 10 }}>
          <FileIcon entry={{ path: name, name, isDir }} size={10} />
          <span className="cut">{name}</span>
        </li>
      ))}
    </ul>
  );
}
