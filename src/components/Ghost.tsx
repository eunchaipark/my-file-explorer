import { Folder } from 'lucide-react';
import { useEffect, useState } from 'react';
import { onCore } from '../lib/host';

/** 탭이나 폴더를 창 밖으로 끄는 동안 포인터를 따라다니는 작은 창 */
export function Ghost() {
  const [title, setTitle] = useState(() => (window as { dragged?: string }).dragged ?? '');
  useEffect(() => {
    const listening = onCore((event) => event.type === 'ghost' && setTitle(event.data));
    return () => void listening.then((stop) => stop());
  }, []);
  return (
    <div className="ghost">
      <div><Folder size={16} strokeWidth={1.5} /><span className="cut">{title}</span></div>
      <p />
    </div>
  );
}
