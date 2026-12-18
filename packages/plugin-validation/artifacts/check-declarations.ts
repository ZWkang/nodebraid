import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectDeclarations } from '../../../scripts/collect-declarations';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const indexDeclaration = await readFile(join(dist, 'index.d.ts'), 'utf8');
assert.match(indexDeclaration, /ValidationFinding/);
assert.match(indexDeclaration, /ValidationRuleContribution/);
assert.match(indexDeclaration, /ValidationRuleRegistration/);
assert.match(indexDeclaration, /ValidationService/);
assert.match(indexDeclaration, /validationService/);
assert.match(indexDeclaration, /validationPlugin/);
assert.match(indexDeclaration, /createValidationRulePlugin/);
assert.match(indexDeclaration, /ValidationError/);
assert.match(indexDeclaration, /validationDiagnosticEvents/);

for (const declaration of await collectDeclarations(dist)) {
  assert.doesNotMatch(
    declaration.contents,
    /(?:from\s+|import\()["'](?:@nodebraid\/core|cordis|rxjs|@nodebraid\/renderer-|@nodebraid\/session-|@nodebraid\/interaction-|@nodebraid\/preset-|@nodebraid\/plugin-session|@nodebraid\/plugin-renderer|@nodebraid\/plugin-interaction)/,
  );
  assert.doesNotMatch(declaration.contents, /\b(?:SVGElement|HTMLElement|Context|Fiber)\b/);
}

const packageExports = await import('@nodebraid/plugin-validation');
assert.deepEqual(Object.keys(packageExports).sort(), [
  'ValidationError',
  'createValidationRulePlugin',
  'validationDiagnosticEvents',
  'validationPlugin',
  'validationService',
]);
