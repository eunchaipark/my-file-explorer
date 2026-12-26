import { ChevronDown } from 'lucide-react';
import { useEffect } from 'react';
import * as act from '../../actions';
import { toward } from '../../lib/format';
import { host } from '../../lib/host';
import { isProgram, isShortcut, isZip } from '../../lib/kinds';
import { extOf, nameOf } from '../../lib/paths';
import { programChoices } from '../../menus';
import { useCore } from '../../state/core';
import { programsOf, useProgramNames } from '../../state/places';
import { activePane } from '../../state/tabs';
import { openMenu, report } from '../../state/ui';

/** ‘엑셀로 열기’. 옆의 화살표를 누르면 다른 프로그램이 나온다. 미리보기의 주요 버튼인데, zip에서는 바로 아래의 ‘압축 풀기’가 그렇다. */
export function OpenWith({ path }: { path: string }) {
  const name = nameOf(path);
  const own = isProgram(name) || isShortcut(name);
  const onWindows = useCore((state) => state.onWindows);
  const found = useProgramNames((names) => names[extOf(name)]);
  useEffect(() => {
    if (!own) void programsOf(path);
  }, [path, own]);

  const kind = isZip(name) ? undefined : 'primary';
  const none = onWindows && !own && found?.default === null;
  const open = () => (none ? void host.openWith(path, null).catch(report) : void act.openEntry(activePane().id, { path, name, isDir: false }));
  return (
    <div className="open-with">
      <button type="button" className="button" data-kind={kind} onClick={open}>
        <span className="cut">{none ? '프로그램 고르기' : found?.default && !own ? `${toward(found.default.name)} 열기` : '열기'}</span>
      </button>
      {onWindows && !own && (
        <button
          type="button" className="button" data-kind={kind} aria-label="다른 프로그램" data-tip="다른 프로그램" aria-haspopup="menu"
          onClick={(event) => {
            const { x, y, width, height } = event.currentTarget.getBoundingClientRect();
            void programsOf(path).then((programs) => openMenu({ x, y, width, height }, programChoices(path, programs)));
          }}
        >
          <ChevronDown size={16} strokeWidth={1.5} />
        </button>
      )}
    </div>
  );
}
