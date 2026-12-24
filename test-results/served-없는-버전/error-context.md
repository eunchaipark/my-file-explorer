# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: served.spec.ts >> 없는 버전
- Location: ../../../tmp/claude-0/s/880161557424/scratchpad/served/served.spec.ts:2:110

# Error details

```
Error: expect(received).toBe(expected) // Object.is equality

Expected: "9.9.9"
Received: "0.3.0"

Call Log:
- Timeout 5000ms exceeded while waiting on the predicate
```

# Test source

```ts
  1 | import { expect, test } from '/home/user/my-file-explorer/node_modules/@playwright/test/index.mjs';
  2 | for (const [name, version, timeout] of [['맞는 버전', '0.3.0', 20_000], ['없는 버전', '9.9.9', 5_000]] as const) test(name, async () => {
  3 |   const latest = 'https://github.com/eunchaipark/my-file-explorer/releases/latest/download/latest.json';
  4 |   const served = async () => ((await (await fetch(latest)).json()) as { version: string }).version;
> 5 |   await expect.poll(() => served().catch(() => null), { timeout, intervals: [2000] }).toBe(version);
    |                                                                                       ^ Error: expect(received).toBe(expected) // Object.is equality
  6 | });
  7 | 
```