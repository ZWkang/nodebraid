import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectDeclarations } from '../../../scripts/collect-declarations';

const forbiddenImport = /(?:from\s+|import\()["'](?:@nodebraid\/(?:core|renderer-[^"']+)|cordis|rxjs)["']/;
const forbiddenCordisType = /\b(?:CordisError|Effect|Fiber|FiberState)\b/;

const pluginDist = fileURLToPath(new URL('../dist/', import.meta.url));
const pluginDeclaration = await readFile(join(pluginDist, 'index.d.ts'), 'utf8');
assert.match(pluginDeclaration, /HistoryCoalesceContext/);
assert.match(pluginDeclaration, /HistoryConfig/);
assert.match(pluginDeclaration, /HistoryGroup/);
assert.match(pluginDeclaration, /HistoryGroupOptions/);
assert.match(pluginDeclaration, /HistoryGroupService/);
assert.match(pluginDeclaration, /HistorySavepointService/);
assert.match(pluginDeclaration, /HistoryService/);
assert.match(pluginDeclaration, /HistorySnapshot/);
assert.match(pluginDeclaration, /export \{ establishHistoryBaselineCommand, redoCommand, undoCommand \}/);
assert.match(pluginDeclaration, /export \{ HistoryError/);
assert.match(pluginDeclaration, /export \{ historyDiagnosticEvents \}/);
assert.match(
  pluginDeclaration,
  /export \{ historyGroupService, historyPlugin, historySavepointService, historyService \}/,
);

for (const declaration of await collectDeclarations(pluginDist)) {
  assert.doesNotMatch(declaration.contents, forbiddenImport, declaration.path);
  assert.doesNotMatch(declaration.contents, forbiddenCordisType, declaration.path);
}

const pluginPackageName = '@nodebraid/plugin-history';
const pluginPackage = (await import(pluginPackageName)) as typeof import('../src/index');
assert.equal(pluginPackage.undoCommand.id, 'history.undo');
assert.equal(pluginPackage.redoCommand.id, 'history.redo');
assert.equal(pluginPackage.establishHistoryBaselineCommand.id, 'history.establish-baseline');
assert.equal(pluginPackage.historyDiagnosticEvents.coalesceFault, 'nodebraid.plugin.history.coalesce.fault');
assert.equal(pluginPackage.historyDiagnosticEvents.recordFilterFault, 'nodebraid.plugin.history.record-filter.fault');
assert.ok(pluginPackage.historyGroupService);
assert.ok(pluginPackage.historyPlugin);
assert.ok(pluginPackage.historySavepointService);
assert.ok(pluginPackage.historyService);
