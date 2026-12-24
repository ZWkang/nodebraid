import { afterEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  loadEvidenceBundle,
  renderEvidenceBlock,
  replaceEvidenceBlock,
  publishEvidence,
  resolveEvidencePullRequest,
} from '../scripts/pr-evidence';

const directories: string[] = [];
const head = 'a'.repeat(40);
const source = { base: 'b'.repeat(40), head, tree: 'c'.repeat(40), patch: 'd'.repeat(64) };
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'nodebraid-evidence-'));
  directories.push(directory);
  const bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jN3sAAAAASUVORK5CYII=',
    'base64',
  );
  writeFileSync(join(directory, 'after.png'), bytes);
  const manifest = {
    schemaVersion: 1,
    source,
    status: 'passed',
    scenes: [
      { id: 'viewport', title: 'Zoom and reset', status: 'passed', steps: ['Click Zoom in'], artifacts: ['after.png'] },
    ],
    artifacts: [{ path: 'after.png', kind: 'screenshot', sha256: createHash('sha256').update(bytes).digest('hex') }],
  };
  writeFileSync(join(directory, 'preview.json'), JSON.stringify(manifest));
  return { directory, manifest };
}
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

test('publishes actual checksummed evidence and preserves author text on repeated updates', async () => {
  const { directory } = fixture();
  const bundle = await loadEvidenceBundle(directory, head);
  const block = renderEvidenceBlock(bundle, 'ZWkang/nodebraid', 45);
  const body = replaceEvidenceBlock('## Purpose\n\nKeep this explanation.', block);
  expect(body).toContain('Keep this explanation.');
  expect(body).not.toContain('after.png');
  expect(body).not.toContain('Click Zoom in');
  expect(body).toContain('/preview');
  expect(body).toContain(head);
  expect(replaceEvidenceBlock(body, block)).toBe(body);
  expect(block).toContain('未提供');
});

test('rejects stale source, tampered bytes and files outside the evidence directory', async () => {
  const { directory, manifest } = fixture();
  await expect(loadEvidenceBundle(directory, 'e'.repeat(40))).rejects.toThrow(/head/i);
  writeFileSync(join(directory, 'after.png'), 'changed');
  await expect(loadEvidenceBundle(directory, head)).rejects.toThrow(/digest|hash/i);
  manifest.artifacts[0]!.path = '../outside.png';
  writeFileSync(join(directory, 'preview.json'), JSON.stringify(manifest));
  await expect(loadEvidenceBundle(directory, head)).rejects.toThrow(/path/i);
});

test('rejects symlinks and inconsistent scene artifact references', async () => {
  const { directory, manifest } = fixture();
  mkdirSync(join(directory, 'linked'));
  symlinkSync(join(directory, 'after.png'), join(directory, 'linked', 'alias.png'));
  manifest.artifacts[0]!.path = 'linked/alias.png';
  writeFileSync(join(directory, 'preview.json'), JSON.stringify(manifest));
  await expect(loadEvidenceBundle(directory, head)).rejects.toThrow(/symlink/i);
  manifest.artifacts[0]!.path = 'after.png';
  manifest.scenes[0]!.artifacts = ['missing.png'];
  writeFileSync(join(directory, 'preview.json'), JSON.stringify(manifest));
  await expect(loadEvidenceBundle(directory, head)).rejects.toThrow(/artifact/i);
});

test('a failed scenario stays failed in the published report', async () => {
  const { directory, manifest } = fixture();
  manifest.status = 'failed';
  manifest.scenes[0]!.status = 'failed';
  Object.assign(manifest.scenes[0]!, { error: 'Expected zoom 1.20, received 1.00' });
  writeFileSync(join(directory, 'preview.json'), JSON.stringify(manifest));
  const block = renderEvidenceBlock(await loadEvidenceBundle(directory, head), 'ZWkang/nodebraid', 45);
  expect(block).toContain('failed');
  expect(block).toContain('Expected zoom');
});

test('a changed PR head prevents all publication writes', async () => {
  const { directory } = fixture();
  const bundle = await loadEvidenceBundle(directory, head);
  const requests: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request) {
      requests.push(request.method);
      return Response.json({
        state: 'open',
        head: { sha: 'e'.repeat(40) },
        base: { repo: { full_name: 'ZWkang/nodebraid' } },
      });
    },
  });
  try {
    await expect(
      publishEvidence(bundle, { repository: 'ZWkang/nodebraid', pr: 45, token: 'test-token', api: server.url.origin }),
    ).rejects.toThrow(/head/i);
    expect(requests).toEqual(['GET']);
  } finally {
    await server.stop(true);
  }
});

test('publishes media through Git data, updates only the evidence block and reads it back', async () => {
  const { directory } = fixture();
  const bundle = await loadEvidenceBundle(directory, head);
  let body = '## Author summary\n\nKeep my explanation.';
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const path = new URL(request.url).pathname.replace('/repos/ZWkang/nodebraid', '');
      if (request.method !== 'GET') {
        const data = (await request.json()) as Record<string, unknown>;
        writes.push({ path, body: data });
        if (path === '/git/blobs')
          return Response.json({ sha: createHash('sha1').update(String(data.content)).digest('hex') });
        if (path === '/git/trees') return Response.json({ sha: '1'.repeat(40) });
        if (path === '/git/commits') return Response.json({ sha: '2'.repeat(40) });
        if (path === '/git/refs') return Response.json({ ref: data.ref, object: { sha: data.sha } });
        if (path === '/pulls/45') {
          body = String(data.body);
          return Response.json({ body });
        }
      }
      if (path === '/pulls/45')
        return Response.json({
          state: 'open',
          head: { sha: head },
          base: { repo: { full_name: 'ZWkang/nodebraid' } },
          body,
        });
      if (path === `/git/commits/${head}`) return Response.json({ tree: { sha: source.tree } });
      return Response.json({ message: 'Not found' }, { status: 404 });
    },
  });
  try {
    const receipt = await publishEvidence(bundle, {
      repository: 'ZWkang/nodebraid',
      pr: 45,
      token: 'test-token',
      api: server.url.origin,
    });
    expect(receipt.head).toBe(head);
    expect(receipt.body).toContain('Keep my explanation.');
    const commitWrite = writes.find((write) => write.path === '/git/commits');
    expect(commitWrite?.body.parents).toEqual([]);
    expect(writes.find((write) => write.path === '/git/refs')?.body.ref).toBe('refs/heads/pr-evidence');
    const tree = writes.find((write) => write.path === '/git/trees')!.body.tree as { path: string }[];
    expect(tree.map((entry) => entry.path)).toEqual([
      `pr-45/${head}/preview/after.png`,
      `pr-45/${head}/preview/preview.json`,
    ]);
    expect(writes.filter((write) => write.path === '/pulls/45')).toHaveLength(1);
  } finally {
    await server.stop(true);
  }
});

test('cannot publish claimed evidence for another source tree', async () => {
  const { directory } = fixture();
  const bundle = await loadEvidenceBundle(directory, head);
  const writes: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request) {
      if (request.method !== 'GET') writes.push(request.method);
      if (request.url.endsWith('/pulls/45'))
        return Response.json({ state: 'open', head: { sha: head }, base: { repo: { full_name: 'ZWkang/nodebraid' } } });
      return Response.json({ tree: { sha: 'f'.repeat(40) } });
    },
  });
  try {
    await expect(
      publishEvidence(bundle, { repository: 'ZWkang/nodebraid', pr: 45, token: 'test-token', api: server.url.origin }),
    ).rejects.toThrow(/tree/i);
    expect(writes).toEqual([]);
  } finally {
    await server.stop(true);
  }
});

test('rejects a success claim without screenshots and malformed PR markers', async () => {
  const { directory, manifest } = fixture();
  manifest.scenes[0]!.artifacts = [];
  writeFileSync(join(directory, 'preview.json'), JSON.stringify(manifest));
  await expect(loadEvidenceBundle(directory, head)).rejects.toThrow(/screenshot/i);
  expect(() => replaceEvidenceBlock('author\n<!-- nodebraid-evidence:begin -->unfinished', 'new')).toThrow(/markers/i);
});

test('resolves an empty workflow PR association from current commit-linked PRs only', () => {
  const current = { number: 45, state: 'open', head: { sha: head }, base: { repo: { full_name: 'ZWkang/nodebraid' } } };
  const closed = { ...current, number: 10, state: 'closed' };
  expect(resolveEvidencePullRequest([closed, current], 'ZWkang/nodebraid', head)).toBe(45);
  expect(() => resolveEvidencePullRequest([closed], 'ZWkang/nodebraid', head)).toThrow(/current|head/);
  expect(() => resolveEvidencePullRequest([current, { ...current, number: 46 }], 'ZWkang/nodebraid', head)).toThrow(
    /ambiguous/,
  );
});

test('untrusted preview names cannot address the independent review namespace', async () => {
  const { directory, manifest } = fixture();
  mkdirSync(join(directory, 'logs'));
  const forgedLog = Buffer.from('invented check success');
  const forgedReport = Buffer.from('{"review":"invented"}');
  writeFileSync(join(directory, 'logs/full-check.log'), forgedLog);
  writeFileSync(join(directory, 'report.json'), forgedReport);
  manifest.artifacts.push(
    { path: 'logs/full-check.log', kind: 'log', sha256: createHash('sha256').update(forgedLog).digest('hex') },
    { path: 'report.json', kind: 'snapshot', sha256: createHash('sha256').update(forgedReport).digest('hex') },
  );
  writeFileSync(join(directory, 'preview.json'), JSON.stringify(manifest));
  const bundle = await loadEvidenceBundle(directory, head, true);
  expect([...bundle.files.keys()]).toContain('preview/logs/full-check.log');
  expect([...bundle.files.keys()]).toContain('preview/report.json');
  expect([...bundle.files.keys()].every((path) => path.startsWith('preview/'))).toBe(true);
  expect(bundle.report).toBeUndefined();
});

for (const incomingKind of ['preview', 'review'] as const) {
  test(`${incomingKind}-only publication refuses a different saved base/patch before uploading`, async () => {
    const { directory } = fixture();
    if (incomingKind === 'review') {
      rmSync(join(directory, 'preview.json'));
      const bytes = Buffer.from('# Actual independent report');
      writeFileSync(join(directory, 'report.md'), bytes);
      writeFileSync(
        join(directory, 'report.json'),
        JSON.stringify({
          schemaVersion: 1,
          source,
          artifacts: [{ path: 'report.md', kind: 'report', sha256: createHash('sha256').update(bytes).digest('hex') }],
        }),
      );
    }
    const bundle = await loadEvidenceBundle(directory, head);
    const counterpart = incomingKind === 'preview' ? 'review/report.json' : 'preview/preview.json';
    const writes: string[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (request.method !== 'GET') {
          writes.push(path);
          return new Response('Unexpected write', { status: 500 });
        }
        if (path.endsWith('/pulls/45'))
          return Response.json({
            state: 'open',
            head: { sha: head },
            base: { repo: { full_name: 'ZWkang/nodebraid' } },
            body: 'original',
          });
        if (path.includes('/git/ref/')) return Response.json({ object: { sha: 'f'.repeat(40) } });
        if (path.includes('/git/commits/')) return Response.json({ tree: { sha: source.tree } });
        if (path.endsWith(counterpart))
          return Response.json({
            encoding: 'base64',
            content: Buffer.from(
              JSON.stringify({
                schemaVersion: 1,
                source: { ...source, base: 'e'.repeat(40), patch: 'f'.repeat(64) },
                artifacts: [],
              }),
            ).toString('base64'),
          });
        return new Response('Missing', { status: 404 });
      },
    });
    try {
      await expect(
        publishEvidence(bundle, {
          repository: 'ZWkang/nodebraid',
          pr: 45,
          token: 'test-token',
          api: server.url.origin,
        }),
      ).rejects.toThrow(/base|scope/);
      expect(writes).toEqual([]);
    } finally {
      await server.stop(true);
    }
  });
}

test('preserving a previous report requires its original artifact bytes to match', async () => {
  const { directory } = fixture();
  const bundle = await loadEvidenceBundle(directory, head);
  const writes: string[] = [];
  const saved = {
    schemaVersion: 1,
    source,
    artifacts: [
      { path: 'report.md', kind: 'report', sha256: createHash('sha256').update('original review').digest('hex') },
    ],
  };
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request) {
      const path = new URL(request.url).pathname;
      if (request.method !== 'GET') {
        writes.push(path);
        return new Response('Unexpected write', { status: 500 });
      }
      if (path.endsWith('/pulls/45'))
        return Response.json({
          state: 'open',
          head: { sha: head },
          base: { repo: { full_name: 'ZWkang/nodebraid' } },
          body: 'original',
        });
      if (path.includes('/git/ref/')) return Response.json({ object: { sha: 'f'.repeat(40) } });
      if (path.includes('/git/commits/')) return Response.json({ tree: { sha: source.tree } });
      if (path.endsWith('/review/report.json'))
        return Response.json({ encoding: 'base64', content: Buffer.from(JSON.stringify(saved)).toString('base64') });
      if (path.endsWith('/review/report.md'))
        return Response.json({ encoding: 'base64', content: Buffer.from('tampered review').toString('base64') });
      return new Response('Missing', { status: 404 });
    },
  });
  try {
    await expect(
      publishEvidence(bundle, { repository: 'ZWkang/nodebraid', pr: 45, token: 'test-token', api: server.url.origin }),
    ).rejects.toThrow(/digest/);
    expect(writes).toEqual([]);
  } finally {
    await server.stop(true);
  }
});

test('publish-pr-evidence rejects non-canonical, non-positive, or unsafe PR numbers in prepare and direct publish modes', () => {
  const { directory } = fixture();
  const script = resolve('scripts/publish-pr-evidence.ts');
  for (const badPr of ['0', '-5', '', '042', ' 42 ', '42.5', 'abc', '9007199254740992']) {
    const rejected = Bun.spawnSync([process.execPath, script, 'prepare', directory, 'ZWkang/nodebraid', badPr, head]);
    expect(rejected.exitCode).not.toBe(0);
    expect(rejected.stderr.toString()).toContain('PR number must be a canonical positive integer');
  }
  for (const badPr of ['', '0', '-5', '042', '9007199254740992']) {
    const rejectedDirect = Bun.spawnSync([process.execPath, script, directory, badPr, head], {
      env: {
        ...process.env,
        GITHUB_REPOSITORY: 'ZWkang/nodebraid',
        GITHUB_TOKEN: 'test-token',
        GITHUB_EVENT_PATH: join(directory, 'missing-event.json'),
      },
    });
    expect(rejectedDirect.exitCode).not.toBe(0);
    expect(rejectedDirect.stderr.toString()).toContain('PR number must be a canonical positive integer');
  }
  const ok = Bun.spawnSync([process.execPath, script, 'prepare', directory, 'ZWkang/nodebraid', '42', head]);
  expect(ok.exitCode).toBe(0);
  const plan = JSON.parse(readFileSync(join(directory, 'publication-input.json'), 'utf8')) as {
    pr: number;
    prefix: string;
    block: string;
  };
  expect(plan.pr).toBe(42);
  expect(plan.prefix).toBe(`pr-42/${head}`);
  expect(plan.block).toContain(`pr-42/${head}/`);
});

test('hard privacy red line rejects local info or credentials before bundle load and before any GitHub write', async () => {
  const { directory, manifest } = fixture();
  const disallowedEmail = ['person', 'corp-internal.net'].join('@');
  const syntheticToken = ['ghp', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456'].join('_');
  const leakyLog = Buffer.from(`Failed at /Users/alice/Desktop/project/index.ts with ${disallowedEmail}\n`);
  writeFileSync(join(directory, 'actions.log'), leakyLog);
  manifest.artifacts.push({
    path: 'actions.log',
    kind: 'log',
    sha256: createHash('sha256').update(leakyLog).digest('hex'),
  });
  writeFileSync(join(directory, 'preview.json'), JSON.stringify(manifest));
  await expect(loadEvidenceBundle(directory, head)).rejects.toThrow(/privacy red line/i);

  // Also verify publishEvidence itself blocks a synthetically constructed leaky bundle without making network writes.
  const writes: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request) {
      writes.push(`${request.method} ${new URL(request.url).pathname}`);
      return Response.json({});
    },
  });
  try {
    await expect(
      publishEvidence(
        {
          source,
          files: new Map([['review/report.md', Buffer.from(`token ${syntheticToken}`)]]),
        },
        { repository: 'ZWkang/nodebraid', pr: 45, token: 'test-token', api: server.url.origin },
      ),
    ).rejects.toThrow(/privacy red line/i);
    expect(writes).toEqual([]);
  } finally {
    await server.stop(true);
  }
});

test('rejects disallowed ad-hoc review files and redundant preview process artifacts', async () => {
  for (const [relativePath, kind] of [
    ['ffmpeg.log', 'log'],
    ['viewport/ffmpeg.log', 'log'],
    ['viewport/review-encoding.log', 'log'],
    ['viewport/recording.mp4', 'recording'],
  ] as const) {
    const { directory, manifest } = fixture();
    const bytes = Buffer.from('process artifact\n');
    mkdirSync(join(directory, 'viewport'), { recursive: true });
    writeFileSync(join(directory, relativePath), bytes);
    manifest.artifacts.push({
      path: relativePath,
      kind,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
    writeFileSync(join(directory, 'preview.json'), JSON.stringify(manifest));
    await expect(loadEvidenceBundle(directory, head)).rejects.toThrow(/Disallowed preview process artifact/i);
  }

  const { directory } = fixture();
  rmSync(join(directory, 'preview.json'));
  mkdirSync(join(directory, 'performance'));
  const reportBytes = Buffer.from('# Report\n');
  const perfBytes = Buffer.from('{"cpuCount":12}\n');
  writeFileSync(join(directory, 'report.md'), reportBytes);
  writeFileSync(join(directory, 'performance/environment.json'), perfBytes);
  writeFileSync(
    join(directory, 'report.json'),
    JSON.stringify({
      schemaVersion: 1,
      source,
      artifacts: [
        { path: 'report.md', kind: 'report', sha256: createHash('sha256').update(reportBytes).digest('hex') },
        {
          path: 'performance/environment.json',
          kind: 'report',
          sha256: createHash('sha256').update(perfBytes).digest('hex'),
        },
      ],
    }),
  );
  await expect(loadEvidenceBundle(directory, head)).rejects.toThrow(/Disallowed review artifact/i);
});

test('retries PATCH 422 ref lease conflict by re-reading ref/tree, reusing blobs, and recomposing with force: false', async () => {
  const { directory } = fixture();
  const bundle = await loadEvidenceBundle(directory, head);
  let body = '## Author summary\n\nKeep my explanation.';
  const initialRefSha = '1'.repeat(40);
  const initialTreeSha = '2'.repeat(40);
  const concurrentRefSha = '3'.repeat(40);
  const concurrentTreeSha = '4'.repeat(40);
  const reportBytes = Buffer.from('# Concurrent review report\n');
  const reportManifest = JSON.stringify({
    schemaVersion: 1,
    source,
    artifacts: [{ path: 'report.md', kind: 'report', sha256: createHash('sha256').update(reportBytes).digest('hex') }],
  });

  let refHead = initialRefSha;
  let patchAttempts = 0;
  let blobUploads = 0;
  let commitCounter = 0;
  const treeBaseShas: (string | undefined)[] = [];
  const commitParents: string[][] = [];
  const patchPayloads: { sha: string; force: boolean }[] = [];
  const retryAttempts: number[] = [];

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const url = new URL(request.url);
      const path = url.pathname.replace('/repos/ZWkang/nodebraid', '');
      if (request.method === 'GET') {
        if (path === '/pulls/45')
          return Response.json({
            state: 'open',
            head: { sha: head },
            base: { repo: { full_name: 'ZWkang/nodebraid' } },
            body,
          });
        if (path === `/git/commits/${head}`) return Response.json({ tree: { sha: source.tree } });
        if (path === '/git/ref/heads/pr-evidence') return Response.json({ object: { sha: refHead } });
        if (path === `/git/commits/${initialRefSha}`) return Response.json({ tree: { sha: initialTreeSha } });
        if (path === `/git/commits/${concurrentRefSha}`) return Response.json({ tree: { sha: concurrentTreeSha } });
        if (url.searchParams.get('ref') === concurrentRefSha) {
          if (path === `/contents/pr-45/${head}/review/report.json`)
            return Response.json({ encoding: 'base64', content: Buffer.from(reportManifest).toString('base64') });
          if (path === `/contents/pr-45/${head}/review/report.md`)
            return Response.json({ encoding: 'base64', content: reportBytes.toString('base64') });
        }
        return Response.json({ message: 'Not found' }, { status: 404 });
      }
      const data = (await request.json()) as Record<string, unknown>;
      if (path === '/git/blobs') {
        blobUploads++;
        return Response.json({ sha: createHash('sha1').update(String(data.content)).digest('hex') });
      }
      if (path === '/git/trees') {
        treeBaseShas.push(data.base_tree as string | undefined);
        return Response.json({ sha: `${treeBaseShas.length}`.repeat(40) });
      }
      if (path === '/git/commits') {
        commitCounter++;
        commitParents.push(data.parents as string[]);
        return Response.json({ sha: `${commitCounter + 4}`.repeat(40) });
      }
      if (path === '/git/refs/heads/pr-evidence' && request.method === 'PATCH') {
        patchAttempts++;
        patchPayloads.push({ sha: String(data.sha), force: Boolean(data.force) });
        if (patchAttempts === 1) {
          refHead = concurrentRefSha;
          return Response.json({ message: 'Update is not a fast forward', status: '422' }, { status: 422 });
        }
        refHead = String(data.sha);
        return Response.json({ ref: 'refs/heads/pr-evidence', object: { sha: refHead } });
      }
      if (path === '/pulls/45' && request.method === 'PATCH') {
        body = String(data.body);
        return Response.json({ body });
      }
      return Response.json({ message: `Unexpected ${request.method} ${path}` }, { status: 500 });
    },
  });
  try {
    const receipt = await publishEvidence(bundle, {
      repository: 'ZWkang/nodebraid',
      pr: 45,
      token: 'test-token',
      api: server.url.origin,
      retryDelayMs: (attempt) => {
        retryAttempts.push(attempt);
        return 0;
      },
    });
    expect(patchAttempts).toBe(2);
    expect(retryAttempts).toEqual([1]);
    expect(blobUploads).toBe(bundle.files.size);
    expect(treeBaseShas).toEqual([initialTreeSha, concurrentTreeSha]);
    expect(commitParents).toEqual([[initialRefSha], [concurrentRefSha]]);
    expect(patchPayloads).toEqual([
      { sha: '5'.repeat(40), force: false },
      { sha: '6'.repeat(40), force: false },
    ]);
    expect(receipt.evidenceCommit).toBe('6'.repeat(40));
    expect(receipt.body).toContain(`pr-45/${head}/review/report.md`);
    expect(receipt.body).toContain(`pr-45/${head}/preview`);
  } finally {
    await server.stop(true);
  }
});

test('retries POST 422 when pr-evidence branch is created concurrently, then reads ref and PATCHes', async () => {
  const { directory } = fixture();
  const bundle = await loadEvidenceBundle(directory, head);
  let body = '## Author summary';
  const concurrentRefSha = '7'.repeat(40);
  const concurrentTreeSha = '8'.repeat(40);

  let refHead: string | undefined;
  let postRefAttempts = 0;
  let patchRefAttempts = 0;
  let blobUploads = 0;
  const treeBaseShas: (string | undefined)[] = [];
  const commitParents: string[][] = [];

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const path = new URL(request.url).pathname.replace('/repos/ZWkang/nodebraid', '');
      if (request.method === 'GET') {
        if (path === '/pulls/45')
          return Response.json({
            state: 'open',
            head: { sha: head },
            base: { repo: { full_name: 'ZWkang/nodebraid' } },
            body,
          });
        if (path === `/git/commits/${head}`) return Response.json({ tree: { sha: source.tree } });
        if (path === '/git/ref/heads/pr-evidence') {
          if (!refHead) return Response.json({ message: 'Not Found' }, { status: 404 });
          return Response.json({ object: { sha: refHead } });
        }
        if (path === `/git/commits/${concurrentRefSha}`) return Response.json({ tree: { sha: concurrentTreeSha } });
        return Response.json({ message: 'Not Found' }, { status: 404 });
      }
      const data = (await request.json()) as Record<string, unknown>;
      if (path === '/git/blobs') {
        blobUploads++;
        return Response.json({ sha: createHash('sha1').update(String(data.content)).digest('hex') });
      }
      if (path === '/git/trees') {
        treeBaseShas.push(data.base_tree as string | undefined);
        return Response.json({ sha: '9'.repeat(40) });
      }
      if (path === '/git/commits') {
        commitParents.push(data.parents as string[]);
        return Response.json({ sha: commitParents.length === 1 ? 'a'.repeat(40) : 'b'.repeat(40) });
      }
      if (path === '/git/refs' && request.method === 'POST') {
        postRefAttempts++;
        refHead = concurrentRefSha;
        return Response.json({ message: 'Reference already exists', status: '422' }, { status: 422 });
      }
      if (path === '/git/refs/heads/pr-evidence' && request.method === 'PATCH') {
        patchRefAttempts++;
        expect(data.force).toBe(false);
        refHead = String(data.sha);
        return Response.json({ ref: 'refs/heads/pr-evidence', object: { sha: refHead } });
      }
      if (path === '/pulls/45' && request.method === 'PATCH') {
        body = String(data.body);
        return Response.json({ body });
      }
      return Response.json({ message: `Unexpected ${request.method} ${path}` }, { status: 500 });
    },
  });
  try {
    const receipt = await publishEvidence(bundle, {
      repository: 'ZWkang/nodebraid',
      pr: 45,
      token: 'test-token',
      api: server.url.origin,
      retryDelayMs: () => 0,
    });
    expect(postRefAttempts).toBe(1);
    expect(patchRefAttempts).toBe(1);
    expect(blobUploads).toBe(bundle.files.size);
    expect(treeBaseShas).toEqual([undefined, concurrentTreeSha]);
    expect(commitParents).toEqual([[], [concurrentRefSha]]);
    expect(receipt.evidenceCommit).toBe('b'.repeat(40));
  } finally {
    await server.stop(true);
  }
});

test('fails clearly after exhausting max ref lease conflict retries without updating PR body', async () => {
  const { directory } = fixture();
  const bundle = await loadEvidenceBundle(directory, head);
  let patchRefAttempts = 0;
  let prBodyWrites = 0;

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const path = new URL(request.url).pathname.replace('/repos/ZWkang/nodebraid', '');
      if (request.method === 'GET') {
        if (path === '/pulls/45')
          return Response.json({
            state: 'open',
            head: { sha: head },
            base: { repo: { full_name: 'ZWkang/nodebraid' } },
            body: 'original',
          });
        if (path === `/git/commits/${head}`) return Response.json({ tree: { sha: source.tree } });
        if (path === '/git/ref/heads/pr-evidence') return Response.json({ object: { sha: '1'.repeat(40) } });
        if (path === `/git/commits/${'1'.repeat(40)}`) return Response.json({ tree: { sha: '2'.repeat(40) } });
        return Response.json({ message: 'Not Found' }, { status: 404 });
      }
      const data = (await request.json()) as Record<string, unknown>;
      if (path === '/git/blobs')
        return Response.json({ sha: createHash('sha1').update(String(data.content)).digest('hex') });
      if (path === '/git/trees') return Response.json({ sha: '3'.repeat(40) });
      if (path === '/git/commits') return Response.json({ sha: '4'.repeat(40) });
      if (path === '/git/refs/heads/pr-evidence' && request.method === 'PATCH') {
        patchRefAttempts++;
        return Response.json({ message: 'Update is not a fast forward', status: '422' }, { status: 422 });
      }
      if (path === '/pulls/45' && request.method === 'PATCH') {
        prBodyWrites++;
        return Response.json({ body: String(data.body) });
      }
      return Response.json({ message: 'Unexpected' }, { status: 500 });
    },
  });
  try {
    await expect(
      publishEvidence(bundle, {
        repository: 'ZWkang/nodebraid',
        pr: 45,
        token: 'test-token',
        api: server.url.origin,
        maxRefConflictAttempts: 3,
        retryDelayMs: () => 0,
      }),
    ).rejects.toThrow(/after 3 attempts.*422.*Update is not a fast forward/i);
    expect(patchRefAttempts).toBe(3);
    expect(prBodyWrites).toBe(0);
  } finally {
    await server.stop(true);
  }
});

test('does not retry non-422 errors on ref updates', async () => {
  for (const status of [401, 403, 404, 500] as const) {
    const { directory } = fixture();
    const bundle = await loadEvidenceBundle(directory, head);
    let patchRefAttempts = 0;

    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(request) {
        const path = new URL(request.url).pathname.replace('/repos/ZWkang/nodebraid', '');
        if (request.method === 'GET') {
          if (path === '/pulls/45')
            return Response.json({
              state: 'open',
              head: { sha: head },
              base: { repo: { full_name: 'ZWkang/nodebraid' } },
              body: 'original',
            });
          if (path === `/git/commits/${head}`) return Response.json({ tree: { sha: source.tree } });
          if (path === '/git/ref/heads/pr-evidence') return Response.json({ object: { sha: '1'.repeat(40) } });
          if (path === `/git/commits/${'1'.repeat(40)}`) return Response.json({ tree: { sha: '2'.repeat(40) } });
          return Response.json({ message: 'Not Found' }, { status: 404 });
        }
        const data = (await request.json()) as Record<string, unknown>;
        if (path === '/git/blobs')
          return Response.json({ sha: createHash('sha1').update(String(data.content)).digest('hex') });
        if (path === '/git/trees') return Response.json({ sha: '3'.repeat(40) });
        if (path === '/git/commits') return Response.json({ sha: '4'.repeat(40) });
        if (path === '/git/refs/heads/pr-evidence' && request.method === 'PATCH') {
          patchRefAttempts++;
          return Response.json({ message: `Error ${status}` }, { status });
        }
        return Response.json({ message: 'Unexpected' }, { status: 500 });
      },
    });
    try {
      await expect(
        publishEvidence(bundle, {
          repository: 'ZWkang/nodebraid',
          pr: 45,
          token: 'test-token',
          api: server.url.origin,
          maxRefConflictAttempts: 3,
          retryDelayMs: () => 0,
        }),
      ).rejects.toThrow(new RegExp(`GitHub PATCH .*: ${status}`));
      expect(patchRefAttempts).toBe(1);
    } finally {
      await server.stop(true);
    }
  }
});
