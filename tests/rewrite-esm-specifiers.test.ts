import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { rewriteEsmSpecifiers } from '../scripts/rewrite-esm-specifiers';

function withTempDist(run: (distDir: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'nodebraid-rewrite-esm-'));
  const distDir = join(root, 'dist');
  mkdirSync(distDir, { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ type: 'module' }));
  try {
    run(distDir);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('rewrites static, star, side-effect, dynamic, directory, dotted, and declaration relative specifiers for native Node.js', () => {
  withTempDist((distDir) => {
    mkdirSync(join(distDir, 'nested', 'child'), { recursive: true });
    writeFileSync(join(distDir, 'helper.js'), 'export const helper = 1;\n');
    writeFileSync(join(distDir, 'foo.config.js'), 'export const configValue = 2;\n');
    writeFileSync(join(distDir, 'side-effect.js'), 'export const loaded = true;\n');
    writeFileSync(join(distDir, 'lazy.js'), 'export const lazyValue = 3;\n');
    writeFileSync(join(distDir, 'nested', 'index.js'), 'export { helper as nestedHelper } from "../helper";\n');
    writeFileSync(join(distDir, 'nested', 'sibling.js'), 'export { nestedHelper } from ".";\n');
    writeFileSync(join(distDir, 'nested', 'child', 'leaf.js'), 'export { nestedHelper as parentHelper } from "..";\n');
    writeFileSync(
      join(distDir, 'nested', 'index.d.ts'),
      'export type NestedShape = import("../types-only").OnlyType;\n',
    );
    writeFileSync(join(distDir, 'types-only.d.ts'), 'export interface OnlyType { id: string; }\n');
    writeFileSync(
      join(distDir, 'index.js.map'),
      '{"version":3,"file":"index.js","sources":["../src/index.ts"],"mappings":""}\n',
    );
    writeFileSync(
      join(distDir, 'index.js'),
      [
        "import './side-effect';",
        "import { helper } from './helper';",
        "export { configValue } from './foo.config';",
        "export * from './nested';",
        "export * as nestedSibling from './nested/sibling';",
        "export { parentHelper } from './nested/child/leaf';",
        'export async function loadLazy() {',
        "  const a = await import('./lazy');",
        '  const b = await import(`./lazy`);',
        "  const interpolated = `${(await import('./lazy')).lazyValue}`;",
        '  // import "./nonexistent"',
        '  /* export * from "./nonexistent" */',
        '  const fakeString = "import x from \'./nonexistent\'";',
        '  const fakeTemplate = `export * from "./nonexistent"`;',
        '  const fakeRegex = /from "\\.\\/nonexistent"/;',
        '  const obj = { import: (value) => value };',
        "  const untouched = obj.import('./nonexistent') + obj?.import('./nonexistent');",
        '  return { helper, a: a.lazyValue, b: b.lazyValue, interpolated, fakeString, fakeTemplate, fakeRegex: fakeRegex.source, untouched };',
        '}',
        '//# sourceMappingURL=index.js.map',
      ].join('\n'),
    );
    writeFileSync(
      join(distDir, 'index.d.ts'),
      [
        "export { helper } from './helper';",
        "export type * from './types-only';",
        "export type LazyType = import('./lazy').Lazy;",
        "export * from './nested/';",
        '//# sourceMappingURL=index.d.ts.map',
      ].join('\n'),
    );

    const firstPass = rewriteEsmSpecifiers(distDir);
    expect(firstPass.rewrittenFiles).toBe(6);

    const rewrittenIndex = readFileSync(join(distDir, 'index.js'), 'utf8');
    expect(rewrittenIndex).toContain("import './side-effect.js';");
    expect(rewrittenIndex).toContain("import { helper } from './helper.js';");
    expect(rewrittenIndex).toContain("export { configValue } from './foo.config.js';");
    expect(rewrittenIndex).toContain("export * from './nested/index.js';");
    expect(rewrittenIndex).toContain("export * as nestedSibling from './nested/sibling.js';");
    expect(rewrittenIndex).toContain("export { parentHelper } from './nested/child/leaf.js';");
    expect(rewrittenIndex).toContain("await import('./lazy.js')");
    expect(rewrittenIndex).toContain('await import(`./lazy.js`)');
    expect(rewrittenIndex).toContain('// import "./nonexistent"');
    expect(rewrittenIndex).toContain('/* export * from "./nonexistent" */');
    expect(rewrittenIndex).toContain('const fakeString = "import x from \'./nonexistent\'";');
    expect(rewrittenIndex).toContain('const fakeTemplate = `export * from "./nonexistent"`;');
    expect(rewrittenIndex).toContain("obj.import('./nonexistent') + obj?.import('./nonexistent')");
    expect(rewrittenIndex).toContain('//# sourceMappingURL=index.js.map');

    const rewrittenDts = readFileSync(join(distDir, 'index.d.ts'), 'utf8');
    expect(rewrittenDts).toContain("export { helper } from './helper.js';");
    expect(rewrittenDts).toContain("export type * from './types-only.js';");
    expect(rewrittenDts).toContain("export type LazyType = import('./lazy.js').Lazy;");
    expect(rewrittenDts).toContain("export * from './nested/index.js';");
    expect(rewrittenDts).toContain('//# sourceMappingURL=index.d.ts.map');

    expect(readFileSync(join(distDir, 'nested', 'index.js'), 'utf8')).toContain('from "../helper.js"');
    expect(readFileSync(join(distDir, 'nested', 'sibling.js'), 'utf8')).toContain('from "./index.js"');
    expect(readFileSync(join(distDir, 'nested', 'child', 'leaf.js'), 'utf8')).toContain('from "../index.js"');
    expect(readFileSync(join(distDir, 'nested', 'index.d.ts'), 'utf8')).toContain('import("../types-only.js")');

    // Second pass must be a strict idempotent no-op.
    const secondPass = rewriteEsmSpecifiers(distDir);
    expect(secondPass.rewrittenFiles).toBe(0);

    // Real Node.js execution proves the rewritten fixture loads and executes end-to-end.
    const entryUrl = pathToFileURL(join(distDir, 'index.js')).href;
    const result = spawnSync(
      'node',
      [
        '--input-type=module',
        '-e',
        `const mod = await import(${JSON.stringify(entryUrl)}); const lazy = await mod.loadLazy(); console.log(JSON.stringify({ configValue: mod.configValue, nestedHelper: mod.nestedHelper, sibling: mod.nestedSibling.nestedHelper, parentHelper: mod.parentHelper, a: lazy.a, b: lazy.b, interpolated: lazy.interpolated }));`,
      ],
      { encoding: 'utf8' },
    );
    if (result.error) throw result.error;
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toEqual({
      configValue: 2,
      nestedHelper: 1,
      sibling: 1,
      parentHelper: 1,
      a: 3,
      b: 3,
      interpolated: '3',
    });
  });
});

test('leaves bare specifiers untouched and fails loudly on unresolved relative specifiers', () => {
  withTempDist((distDir) => {
    writeFileSync(join(distDir, 'bare.js'), "import { join } from 'node:path';\nexport { join };\n");
    expect(rewriteEsmSpecifiers(distDir).rewrittenFiles).toBe(0);

    writeFileSync(join(distDir, 'broken.js'), "export * from './does-not-exist';\n");
    expect(() => rewriteEsmSpecifiers(distDir)).toThrow(/Cannot resolve relative ESM specifier "\.\/does-not-exist"/);
  });
});

test('distinguishes control-statement regexes from property-keyword divisions before imports', () => {
  withTempDist((distDir) => {
    writeFileSync(join(distDir, 'dep.js'), 'export const dep = 6;\n');
    writeFileSync(
      join(distDir, 'regex-division.js'),
      [
        'export async function compute(cond, obj) {',
        '  if (cond) /"/.test(\'"\');',
        '  const quote = "ok";',
        "  const ratio = obj.return / 2 + (await import('./dep')).dep / 3;",
        "  const optional = obj?.in / 2 + (await import('./dep')).dep / 3;",
        '  return { quote, ratio, optional };',
        '}',
        "export { dep } from './dep';",
      ].join('\n'),
    );

    expect(rewriteEsmSpecifiers(distDir).rewrittenFiles).toBe(1);
    const rewritten = readFileSync(join(distDir, 'regex-division.js'), 'utf8');
    expect(rewritten).toContain("obj.return / 2 + (await import('./dep.js')).dep / 3;");
    expect(rewritten).toContain("obj?.in / 2 + (await import('./dep.js')).dep / 3;");
    expect(rewritten).toContain("export { dep } from './dep.js';");

    const entryUrl = pathToFileURL(join(distDir, 'regex-division.js')).href;
    const result = spawnSync(
      'node',
      [
        '--input-type=module',
        '-e',
        `const m = await import(${JSON.stringify(entryUrl)}); console.log(JSON.stringify(await m.compute(true, { return: 4, in: 6 })));`,
      ],
      { encoding: 'utf8' },
    );
    if (result.error) throw result.error;
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toEqual({ quote: 'ok', ratio: 4, optional: 5 });
  });
});
