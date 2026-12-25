/** 문서에 쓰인 글꼴이 이 컴퓨터에 있는지 알아본다. */

const known = new Map<string, Promise<boolean>>();

/** 이름은 `HYSMyeongJo-Medium`처럼 파일에 적힌 것이어도 되고, `HY신명조`처럼 고를 때 보이는 것이어도 된다. */
export function isInstalled(name: string): Promise<boolean> {
  let found = known.get(name);
  if (!found) known.set(name, (found = look(name.replace(/["\\]/g, ''))));
  return found;
}

async function look(name: string): Promise<boolean> {
  try {
    await new FontFace('있는지 보기', `local("${name}")`).load();
    return true;
  } catch {
    return differs(name);
  }
}

let pen: CanvasRenderingContext2D | null = null;
const SAMPLE = 'mwil 0123 가나다 힣뷁';

/** 고를 때 보이는 이름으로는 위의 방법이 통하지 않을 수 있다. 없는 글꼴이면 뒤에 적은 것과 너비가 똑같이 나온다. */
function differs(name: string): boolean {
  pen ??= document.createElement('canvas').getContext('2d')!;
  const width = (family: string) => {
    pen!.font = `40px ${family}`;
    return pen!.measureText(SAMPLE).width;
  };
  return ['monospace', 'serif'].some((usual) => width(`"${name}", ${usual}`) !== width(usual));
}
