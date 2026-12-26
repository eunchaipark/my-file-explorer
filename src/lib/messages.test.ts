import { describe, expect, it } from 'vitest';
import type { Job } from '../bindings/core';
import { doing, finished } from './messages';

const job = (more: Partial<Job>): Job => ({
  id: 1, kind: 'unpack', phase: 'done', window: 'w1', count: 1, firstName: '견적서.zip', dest: null, filesDone: 0, filesTotal: 0, progress: 0,
  etaSecs: null, verifying: false, conflicts: [], failures: [], results: [], build: null, cleaned: null, links: 0, ...more,
});

describe('압축을 풀고 만든 뒤의 말', () => {
  it('푼 것은 zip의 이름이나 수로, 만든 것은 만든 zip의 이름으로 알린다', () => {
    expect(finished(job({}))).toBe('‘견적서.zip’의 압축을 풀었습니다');
    expect(finished(job({ count: 3 }))).toBe('3개의 압축을 풀었습니다');
    const packed = { kind: 'pack', firstName: '여행', count: 2, results: ['C:\\일\\여행 사진.zip'] } as const;
    expect(finished(job({ ...packed, results: [...packed.results] }))).toBe('‘여행 사진.zip’으로 압축했습니다');
    expect(finished(job({ phase: 'cancelled' }))).toBe('작업을 그만두었습니다');
  });

  it('빠진 링크가 있으면 몇 개인지 덧붙인다', () => {
    expect(finished(job({ links: 3 }))).toBe('‘견적서.zip’의 압축을 풀었습니다. 다른 곳을 가리키는 링크 3개는 뺐습니다');
    expect(finished(job({ kind: 'pack', links: 1, results: ['C:\\일\\여행.zip'] }))).toBe('‘여행.zip’으로 압축했습니다. 다른 곳을 가리키는 링크 1개는 뺐습니다');
  });

  it('하는 동안에는 무엇을 하고 있는지 적는다', () => {
    expect(doing(job({ phase: 'running' }))).toEqual(['견적서.zip', '압축 푸는 중']);
    expect(doing(job({ phase: 'running', kind: 'pack', count: 1204 }))).toEqual(['1,204개', '압축하는 중']);
    expect(doing(job({ phase: 'diskFull' }))).toEqual(['', '공간이 부족해 멈췄습니다']);
    expect(doing(job({ phase: 'diskFull', kind: 'copy' }))).toEqual(['', '공간이 부족해 복사를 멈췄습니다']);
  });
});
