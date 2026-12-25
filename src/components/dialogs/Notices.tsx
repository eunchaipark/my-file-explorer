import { useEffect, useRef } from 'react';
import { openDialog, report } from '../../state/ui';
import { Button } from '../parts';
import { Dialog } from './Dialog';

/** 앱에 들어 있는 다른 사람의 프로그램과 글꼴, 그리고 그 사용 조건. 빌드할 때 모아 둔 글을 그대로 보여 준다. */
export function Notices() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const stop = new AbortController();
    void (async () => {
      const text = await (await fetch('/licenses.txt', { signal: stop.signal })).text();
      // 긴 글이라 토막으로 나누어, 보이는 토막만 그리게 한다.
      box.current?.append(...text.split(/\n─+\n/).map((part) => Object.assign(document.createElement('div'), { textContent: part })));
    })().catch((error) => stop.signal.aborted || report(error));
    return () => stop.abort();
  }, []);
  const back = () => openDialog({ kind: 'settings' });
  return (
    <Dialog wide title="오픈 소스 고지" onClose={back} footer={<Button kind="primary" autoFocus onClick={back}>닫기</Button>}>
      <div ref={box} className="log notices" role="document" aria-label="오픈 소스 고지" tabIndex={0} />
    </Dialog>
  );
}
