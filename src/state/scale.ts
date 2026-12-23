/** Windows의 글자 크기 설정. 화면은 `--ts`로, 목록의 줄 높이 계산은 여기 있는 값으로 맞춘다. */

import { create } from 'zustand';
import { appWindow } from '../lib/host';

export const useScale = create<{ value: number }>()(() => ({ value: 1 }));

export const textScale = () => useScale.getState().value;

/** 웹뷰가 이미 키워 놓은 만큼은 빼고 키운다. */
export async function applyTextScale(windows: number) {
  const monitor = await appWindow.scaleFactor().catch(() => window.devicePixelRatio);
  const already = window.devicePixelRatio / monitor;
  const value = Math.max(1, Math.round((windows / already) * 100) / 100);
  document.documentElement.style.setProperty('--ts', String(value));
  useScale.setState({ value });
}

/** 여백은 그대로 두고 글자 자리만 키운 길이 */
export const grow = (fixed: number, text: number, scale = textScale()) => Math.round(fixed + text * scale);
