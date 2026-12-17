import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createDocsPreviewHandler } from '../website/scripts/preview';

test('docs preview returns HTTP 400 for malformed percent-encoding, NUL bytes, and path traversal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nodebraid-docs-preview-'));
  writeFileSync(join(root, 'index.html'), '<h1>Home</h1>');
  writeFileSync(join(root, '404.html'), '<h1>Missing</h1>');

  try {
    const handle = createDocsPreviewHandler(root);

    const home = await handle(new Request('http://127.0.0.1:4173/nodebraid/'));
    expect(home.status).toBe(200);
    expect(await home.text()).toBe('<h1>Home</h1>');

    const redirect = await handle(new Request('http://127.0.0.1:4173/nodebraid'));
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get('location')).toBe('http://127.0.0.1:4173/nodebraid/');

    for (const badPath of ['/nodebraid/%E0%A4%A', '/nodebraid/%00index.html', '/nodebraid/..%2Fsecret.txt']) {
      const response = await handle(new Request(`http://127.0.0.1:4173${badPath}`));
      expect(response.status).toBe(400);
      expect(await response.text()).toBe('Invalid documentation path.');
    }

    const missing = await handle(new Request('http://127.0.0.1:4173/nodebraid/does-not-exist'));
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe('<h1>Missing</h1>');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
