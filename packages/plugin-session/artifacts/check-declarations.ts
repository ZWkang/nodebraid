import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectDeclarations } from '../../../scripts/collect-declarations';

const forbiddenImport =
  /(?:from\s+|import\()["'](?:@nodebraid\/core|@nodebraid\/plugin-command|@nodebraid\/history|cordis|rxjs|@nodebraid\/renderer-[^"']+)["']/;
const forbiddenCordisType = /\b(?:Context|CordisError|Effect|Fiber|FiberState)\b/;

const pluginDist = fileURLToPath(new URL('../dist/', import.meta.url));
const pluginDeclaration = await readFile(join(pluginDist, 'index.d.ts'), 'utf8');
for (const expectedType of [
  'SelectionInput',
  'SelectionSnapshot',
  'SessionConfig',
  'SessionService',
  'SessionSnapshot',
  'Viewport',
  'ViewportConstraints',
  'ViewportTransitionFrameScheduler',
  'ViewportTransitionOptions',
  'ViewportTranslateExtent',
  'ZoomLimits',
]) {
  assert.match(pluginDeclaration, new RegExp(`\\b${expectedType}\\b`));
}
assert.match(pluginDeclaration, /export \{ SessionError/);
assert.match(pluginDeclaration, /export \{ sessionDiagnosticEvents \}/);
assert.match(pluginDeclaration, /export \{ sessionPlugin, sessionService \}/);

for (const declaration of await collectDeclarations(pluginDist)) {
  assert.doesNotMatch(declaration.contents, forbiddenImport, declaration.path);
  assert.doesNotMatch(declaration.contents, forbiddenCordisType, declaration.path);
}

const pluginPackageName = '@nodebraid/plugin-session';
const kernelPluginPackageName = '@nodebraid/plugin-kernel';
const runtimePackageName = '@nodebraid/runtime-cordis';
const pluginPackage = (await import(pluginPackageName)) as typeof import('../src/index');
const kernelPluginPackage = await import(kernelPluginPackageName);
const runtimePackage = await import(runtimePackageName);
let snapshot: import('../src/index').SessionSnapshot | undefined;
const consumer = runtimePackage.definePlugin({
  requires: { session: pluginPackage.sessionService },
  setup(context) {
    snapshot = context.services.session.getSnapshot();
  },
});
const host = runtimePackage.createPluginHost();
host.install(kernelPluginPackage.kernelPlugin);
host.install(pluginPackage.sessionPlugin);
const installation = host.install(consumer);
await installation.whenActive();
assert.deepEqual(snapshot, {
  selection: { nodeIds: [], edgeIds: [] },
  viewport: { x: 0, y: 0, zoom: 1 },
});
await host.dispose();
