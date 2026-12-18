import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectDeclarations } from '../../../scripts/collect-declarations';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const indexDeclaration = await readFile(join(dist, 'index.d.ts'), 'utf8');
assert.match(indexDeclaration, /ValidationSeverity/);
assert.match(indexDeclaration, /ValidationTarget/);
assert.match(indexDeclaration, /ValidationIssue/);
assert.match(indexDeclaration, /NodeValidationIssues/);
assert.match(indexDeclaration, /EdgeValidationIssues/);
assert.match(indexDeclaration, /ValidationSnapshot/);
assert.match(indexDeclaration, /getNodeValidationIssues/);
assert.match(indexDeclaration, /getEdgeValidationIssues/);
assert.match(indexDeclaration, /hasValidationErrors/);

for (const declaration of await collectDeclarations(dist)) {
  assert.doesNotMatch(
    declaration.contents,
    /(?:from\s+|import\()["'](?:@nodebraid\/core|cordis|rxjs|@nodebraid\/renderer-|@nodebraid\/session-|@nodebraid\/interaction-|@nodebraid\/port-|@nodebraid\/plugin-)/,
  );
  assert.doesNotMatch(declaration.contents, /\b(?:SVGElement|HTMLElement|Context|Fiber)\b/);
}

const packageExports = await import('@nodebraid/validation-api');
assert.deepEqual(Object.keys(packageExports).sort(), [
  'getEdgeValidationIssues',
  'getNodeValidationIssues',
  'hasValidationErrors',
]);
