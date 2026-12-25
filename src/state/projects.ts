/** 보고 있는 폴더가 프로젝트인지 기억해 둔다. */

import { useEffect } from 'react';
import { create } from 'zustand';
import type { Entry, Project } from '../bindings/core';
import { host } from '../lib/host';
import { pathKey, samePath } from '../lib/paths';
import { core } from './core';
import { useDirs } from './dirs';

/** 이 가운데 하나는 있어야 프로젝트다. 맞는지는 핵심이 안을 읽어 보고 안다. */
const MARK = new RegExp(`^(${[
  'package\\.json', 'pubspec\\.yaml', 'settings\\.gradle(\\.kts)?', 'cargo\\.toml', 'pom\\.xml', 'pyproject\\.toml', 'setup\\.py',
  'requirements\\.txt', 'go\\.mod', 'composer\\.json', 'gemfile', 'cmakelists\\.txt', '\\.git', 'projectsettings',
  '.+\\.(sln|slnx|csproj|fsproj|vbproj)',
].join('|')})$`, 'i');
/** 생기거나 없어지면 만들 수 있는지가 달라지는 것 */
const PART = /^(android|gradlew(\.bat)?)$/i;

const signs = new WeakMap<Entry[], string>();

/** 이 목록에서 프로젝트와 상관있는 것들. 달라지면 다시 물어야 한다. 프로젝트일 리가 없으면 빈 글자다. */
function signOf(entries: Entry[] | undefined): string {
  if (!entries) return '';
  let sign = signs.get(entries);
  if (sign === undefined) {
    const marks = entries.filter((entry) => MARK.test(entry.name));
    const parts = marks.length ? entries.filter((entry) => PART.test(entry.name)) : [];
    // `.git`은 커밋할 때마다 바뀌지만 프로젝트의 종류와는 상관없다.
    sign = [...marks, ...parts].map(({ name, modified }) => (name === '.git' ? name : `${name}:${modified}`)).join('|');
    signs.set(entries, sign);
  }
  return sign;
}

const useAnswers = create<Record<string, { sign: string; project: Project | null }>>()(() => ({}));

/** 이 폴더가 프로젝트면 무엇인지. 아직 모르거나 아니면 null */
export function useProject(path: string | null): Project | null {
  const key = path === null ? '' : pathKey(path);
  const sign = useDirs((state) => signOf(state[key]?.entries));
  const answer = useAnswers((state) => state[key]);
  const asked = answer?.sign === sign;
  useEffect(() => {
    if (path === null || !sign || asked) return;
    let wanted = true;
    void host.projectAt(path).catch(() => null).then((project) => wanted && useAnswers.setState({ [key]: { sign, project } }));
    return () => void (wanted = false);
  }, [key, sign, asked]);
  return sign && answer ? answer.project : null;
}

/** 위쪽 막대에 버튼이 나와 있는 폴더의 프로젝트 */
export const knownProject = (path: string): Project | null => {
  const key = pathKey(path);
  return signOf(useDirs.getState()[key]?.entries) ? (useAnswers.getState()[key]?.project ?? null) : null;
};

/** 이 프로젝트에서 지금 돌고 있거나 차례를 기다리는 빌드 */
export const buildingIn = (path: string) =>
  core().jobs.find((job) => job.build && job.phase !== 'done' && job.phase !== 'cancelled' && samePath(job.build.project, path));

/** 목록에서 가리킨 폴더가 프로젝트인지. 메뉴가 늦게 뜨지 않도록 답이 늦으면 아닌 것으로 친다. */
export const findProject = (path: string): Promise<Project | null> =>
  Promise.race([host.projectAt(path).catch(() => null), new Promise<null>((resolve) => setTimeout(resolve, 150, null))]);
