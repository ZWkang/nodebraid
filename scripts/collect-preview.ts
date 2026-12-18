import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import {
  CdpClient,
  createAgentBrowserRunner,
  createProductionAppServer,
  downloadBrowserFile,
  readAgentBrowserCdpUrl,
} from '../examples/app/browser-tests/browser-test-harness';
import {
  assertPublicEvidenceClean,
  isTextEvidencePath,
  sanitizeEvidenceText,
  type EvidencePrivacyOptions,
} from './evidence-privacy';
import { patchDigest } from './local-agent-run';
import { previewLimitations, selectPreviewScenes, type PreviewScene } from './preview-scenarios';

interface PreviewSource {
  base: string;
  head: string;
  tree: string;
  patch: string;
}

interface PreviewArtifact {
  path: string;
  kind: 'screenshot' | 'recording' | 'snapshot' | 'log';
  sha256: string;
}

interface SceneResult {
  id: string;
  title: string;
  status: 'passed' | 'failed';
  steps: string[];
  error?: string;
  artifacts: string[];
}

interface Preview {
  schemaVersion: 1;
  source: PreviewSource;
  status: 'passed' | 'failed' | 'not-applicable';
  reason?: string;
  limitations: string[];
  scenes: SceneResult[];
  artifacts: PreviewArtifact[];
}

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

function sourceAt(base: string): PreviewSource {
  if (git('status', '--porcelain')) throw new Error('Preview requires a clean committed worktree.');
  return {
    base,
    head: git('rev-parse', 'HEAD'),
    tree: git('rev-parse', 'HEAD^{tree}'),
    patch: patchDigest(base, 'HEAD'),
  };
}

export function createPreviewBrowserRunner(
  executable: string,
  root: string,
  session: string,
  config: string,
  inherited: Readonly<Record<string, string | undefined>> = process.env,
): (args: readonly string[]) => Promise<string> {
  writeFileSync(config, '{}\n', { flag: 'wx' });
  const environment = Object.fromEntries(
    Object.entries(inherited).filter(
      (entry): entry is [string, string] => entry[1] !== undefined && !entry[0].startsWith('AGENT_BROWSER_'),
    ),
  );
  const run = createAgentBrowserRunner(executable, root, session, environment);
  return (args) => run(['--config', config, ...args]);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      base: { type: 'string' },
      out: { type: 'string' },
      all: { type: 'boolean' },
      plan: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(
      'Usage: bun scripts/collect-preview.ts --base <commit> (--out <new-directory> [--all] | --plan [--all])',
    );
    return;
  }
  if (!values.base || (!values.out && !values.plan))
    throw new Error('Expected --base <commit> and --out <new-directory> or --plan.');
  const requestedBase = git('rev-parse', '--verify', '--end-of-options', `${values.base}^{commit}`);
  const base = git('merge-base', requestedBase, 'HEAD');
  const source = sourceAt(base);
  const files = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', base, source.head], {
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean);
  const selected = selectPreviewScenes(files, values.all);
  if (values.plan) {
    console.log(JSON.stringify({ base, head: source.head, scenes: selected.map((scene) => scene.id) }));
    return;
  }
  const out = resolve(values.out!);
  const outExistedBefore = existsSync(out);
  if (outExistedBefore && readdirSync(out).length)
    throw new Error('Preview output must be empty; previous evidence is retained.');
  mkdirSync(out, { recursive: true });
  const root = git('rev-parse', '--show-toplevel');
  const privacy: EvidencePrivacyOptions = { workspaceRoot: root, evidenceOutDir: out };
  const preview: Preview = {
    schemaVersion: 1,
    source,
    status: selected.length ? 'passed' : 'not-applicable',
    limitations: previewLimitations(files),
    scenes: [],
    artifacts: [],
  };
  try {
    if (!selected.length)
      preview.reason = 'No changed Examples Application or Canvas runtime source selects a visible scene.';
    else {
      const buildLogPath = join(out, 'build.log');
      const log = openSync(buildLogPath, 'wx');
      let build;
      try {
        build = spawnSync('bun', ['run', 'example:build'], { stdio: ['ignore', log, log] });
      } finally {
        closeSync(log);
        const sanitizedBuildLog = Buffer.from(
          sanitizeEvidenceText(readFileSync(buildLogPath, 'utf8'), privacy),
          'utf8',
        );
        writeFileSync(buildLogPath, sanitizedBuildLog);
        preview.artifacts.push({
          path: 'build.log',
          kind: 'log',
          sha256: digest(sanitizedBuildLog),
        });
      }
      if (build.error) throw build.error;
      assert.equal(build.status, 0, `Examples production build failed (${build.status}); see build.log.`);
      const ffmpeg = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' });
      if (ffmpeg.error) throw ffmpeg.error;
      assert.equal(
        ffmpeg.status,
        0,
        `ffmpeg is required for real recording: ${sanitizeEvidenceText(`${ffmpeg.stderr ?? ''}`.trim(), privacy) || `exit ${ffmpeg.status}`}`,
      );
      const server = await createProductionAppServer(join(root, 'examples/app'));
      try {
        for (const scene of selected) {
          const result = await collectScene(scene, root, server.url.origin, out, preview.artifacts, privacy);
          preview.scenes.push(result);
          if (result.status === 'failed') preview.status = 'failed';
        }
      } finally {
        await server.stop(true);
      }
    }
    assert.deepEqual(sourceAt(base), source, 'Source changed while collecting preview evidence.');
  } catch (error) {
    preview.status = 'failed';
    preview.reason = sanitizeEvidenceText(String(error), privacy);
  }
  const previewJson = `${JSON.stringify(preview, null, 2)}\n`;
  try {
    assertPublicEvidenceClean(
      [
        ...preview.artifacts
          .filter((artifact) => isTextEvidencePath(artifact.path))
          .map((artifact) => [artifact.path, readFileSync(join(out, artifact.path))] as const),
        ['preview.json', previewJson],
      ],
      privacy,
    );
  } catch (error) {
    if (!outExistedBefore) {
      rmSync(out, { recursive: true, force: true });
    } else {
      for (const entry of readdirSync(out)) {
        rmSync(join(out, entry), { recursive: true, force: true });
      }
    }
    throw error;
  }
  writeFileSync(join(out, 'preview.json'), previewJson);
  console.log(JSON.stringify({ status: preview.status, manifest: join(out, 'preview.json') }));
  if (preview.status === 'failed') process.exitCode = 1;
}

async function collectScene(
  scene: PreviewScene,
  root: string,
  origin: string,
  out: string,
  artifacts: PreviewArtifact[],
  privacy: EvidencePrivacyOptions,
): Promise<SceneResult> {
  const result: SceneResult = { ...scene, status: 'passed', steps: [], artifacts: [] };
  const failures: string[] = [];
  const directory = join(out, scene.id);
  mkdirSync(directory);
  const actionLog = join(directory, 'actions.log');
  writeFileSync(actionLog, `Scene: ${scene.title}\n`, { flag: 'wx' });
  const logAction = (line: string) => appendFileSync(actionLog, `${sanitizeEvidenceText(line, privacy)}\n`);
  const session = `nb-preview-${process.pid}-${randomUUID().slice(0, 8)}`;
  const config = join(directory, 'browser-config.json');
  const execute = createPreviewBrowserRunner(join(root, 'node_modules/.bin/agent-browser'), root, session, config);
  const run = async (args: readonly string[]): Promise<string> => {
    const loggedArgs = args.map((arg) => JSON.stringify(sanitizeEvidenceText(arg, privacy))).join(' ');
    logAction(
      `${new Date().toISOString()} $ agent-browser --session ${session} --config "browser-config.json" ${loggedArgs}`,
    );
    try {
      const output = await execute(args);
      logAction(output);
      return output;
    } catch (error) {
      logAction(`ERROR ${String(error)}`);
      throw error;
    }
  };
  const observe = async <T>(expression: string): Promise<T> => {
    const response = JSON.parse(await run(['eval', expression, '--json'])) as {
      success: boolean;
      data?: { result: T };
      error?: unknown;
    };
    assert.equal(response.success, true, JSON.stringify(response.error));
    assert.ok(response.data, 'Browser observation returned no result.');
    return response.data.result;
  };
  const remember = (file: string, kind: PreviewArtifact['kind']) => {
    const path = `${scene.id}/${file}`;
    const fullPath = join(out, path);
    let content: Buffer;
    if (kind === 'log' || kind === 'snapshot') {
      content = Buffer.from(sanitizeEvidenceText(readFileSync(fullPath, 'utf8'), privacy), 'utf8');
      writeFileSync(fullPath, content);
    } else {
      content = readFileSync(fullPath);
    }
    assert.ok(content.length, `Empty evidence: ${path}`);
    artifacts.push({ path, kind, sha256: digest(content) });
    result.artifacts.push(path);
  };
  const capture = async (name: string) => {
    await run(['screenshot', join(directory, `${name}.png`), '--full']);
    remember(`${name}.png`, 'screenshot');
    writeFileSync(join(directory, `${name}.snapshot.json`), `${await run(['snapshot', '--json'])}\n`);
    remember(`${name}.snapshot.json`, 'snapshot');
  };
  const step = async (label: string, action: () => Promise<unknown>) => {
    result.steps.push(label);
    logAction(`STEP ${label}`);
    await action();
  };
  const metrics = async (expected: Record<string, string>) => {
    const actual = await observe(`new Promise((resolve, reject) => {
      const expected = ${JSON.stringify(expected)}, deadline = Date.now() + 5000;
      const read = () => {
        const actual = Object.fromEntries(Object.keys(expected).map(name => [name,
          document.querySelector('[data-example-metric="' + name + '"]')?.textContent]));
        if (Object.entries(expected).every(([name, value]) => actual[name] === value)) return resolve(actual);
        if (Date.now() >= deadline) return reject(new Error('Metrics did not reach ' + JSON.stringify(expected) + '; actual=' + JSON.stringify(actual)));
        setTimeout(read, 25);
      };
      read();
    })`);
    assert.deepEqual(actual, expected);
  };
  const control = (name: string) => run(['click', `[aria-label="${name}"]`]);
  const center = async (selector: string) => {
    const point = await observe<{ x: number; y: number } | null>(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) return null;
      const bounds = element.getBoundingClientRect();
      return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    })()`);
    assert.ok(point, `Missing visible interaction target: ${selector}`);
    return point;
  };
  let recording = false;
  let client: CdpClient | undefined;
  let pageSession: string | undefined;
  let browserContextId: string | undefined;
  const sendPage = async (method: string, params: Readonly<Record<string, unknown>>) => {
    assert.ok(client && pageSession, 'Expected the owned Examples CDP page.');
    logAction(`CDP ${method} ${JSON.stringify(params)}`);
    return client.send(method, params, pageSession);
  };
  const shortcut = async (key: 'c' | 'd' | 'v') => {
    for (const type of ['keyDown', 'keyUp']) {
      await sendPage('Input.dispatchKeyEvent', {
        type,
        key,
        code: `Key${key.toUpperCase()}`,
        modifiers: 4,
        windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0),
      });
    }
  };
  try {
    await run(['open', `${origin}/basic-svg?lang=en`]);
    await run(['set', 'viewport', '1280', '720']);
    // 0.20 start creates an odd-height page that libx264 cannot encode. Restart
    // begins on this configured page; this fresh session has no prior recording.
    await run(['record', 'restart', join(directory, 'recording.mp4')]);
    recording = true;
    client = await CdpClient.connect(await readAgentBrowserCdpUrl(run));
    const targets = (await client.send('Target.getTargets')) as {
      targetInfos: { targetId: string; type: string; url: string; browserContextId?: string }[];
    };
    const page = targets.targetInfos.find((target) => target.type === 'page' && target.url.startsWith(origin));
    assert.ok(page, 'Expected the owned Examples Application target.');
    browserContextId = page.browserContextId;
    const attachment = (await client.send('Target.attachToTarget', { targetId: page.targetId, flatten: true })) as {
      sessionId: string;
    };
    pageSession = attachment.sessionId;
    await sendPage('Page.bringToFront', {});
    await step('Doctor: wait for the real Examples Application and its initial Canvas', async () => {
      await run(['wait', '[data-example-status="ready"]']);
      assert.equal(await observe('document.querySelectorAll("[data-nodebraid-renderer-svg-root]").length'), 1);
      await metrics({ revision: '1', nodes: '3', edges: '1', selection: 'None', zoom: '1.00×' });
    });
    await capture('before');
    if (scene.id === 'viewport') {
      await step('Zoom in through the toolbar; verify 1.20× and unchanged Document', async () => {
        await control('Zoom in');
        await metrics({ zoom: '1.20×', revision: '1', nodes: '3', edges: '1' });
        await capture('zoomed');
      });
      await step('Reset view; verify the initial 1.00× Viewport', async () => {
        await control('Reset view');
        await metrics({ zoom: '1.00×', revision: '1' });
      });
    } else if (scene.id === 'selection-history') {
      await step('Select Discover and duplicate using a native keyboard shortcut', async () => {
        await run(['click', '[data-nodebraid-node-id="example-discover"]']);
        await metrics({ selection: 'example-discover' });
        await shortcut('d');
        await metrics({ revision: '2', nodes: '4', edges: '1', selection: 'example-duplicate-node-1' });
        await capture('duplicated');
      });
      await step('Undo and redo the duplicate; verify Document counts and revision', async () => {
        await control('Undo');
        await metrics({ revision: '3', nodes: '3', selection: 'None' });
        await control('Redo');
        await metrics({ revision: '4', nodes: '4', selection: 'None' });
      });
    } else if (scene.id === 'port-connection') {
      const connectPorts = async (previewName: string, expected: 'valid' | 'invalid' = 'valid') => {
        await run(['scrollintoview', '.canvas-target']);
        const source = await center(
          '[data-nodebraid-port-node-id="example-compose"][data-nodebraid-port-id="output"][data-nodebraid-port-role="source"]',
        );
        const target = await center(
          '[data-nodebraid-port-node-id="example-ship"][data-nodebraid-port-id="input"][data-nodebraid-port-role="target"]',
        );
        await sendPage('Input.dispatchMouseEvent', { type: 'mouseMoved', ...source, buttons: 0 });
        await sendPage('Input.dispatchMouseEvent', {
          type: 'mousePressed',
          ...source,
          button: 'left',
          buttons: 1,
          clickCount: 1,
        });
        await sendPage('Input.dispatchMouseEvent', { type: 'mouseMoved', ...target, button: 'left', buttons: 1 });
        assert.equal(await observe('document.querySelectorAll("[data-nodebraid-connection-preview]").length'), 1);
        assert.equal(
          await observe(
            `document.querySelector('[data-nodebraid-connection-preview] [data-nodebraid-edge-path]')?.getAttribute('data-nodebraid-edge-path')`,
          ),
          'bezier',
        );
        assert.equal(
          await observe(
            `document.querySelector('[data-nodebraid-connection-preview]')?.getAttribute('data-nodebraid-connection-target')`,
          ),
          expected,
        );
        await capture(previewName);
        await sendPage('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          ...target,
          button: 'left',
          buttons: 0,
          clickCount: 1,
        });
      };
      await step('Check the initial orthogonal Edge, direction arrow and application label', async () => {
        assert.deepEqual(
          await observe(`(() => {
          const edge = document.querySelector('[data-nodebraid-edge-id="example-initial-edge"]');
          return {
            path: edge.querySelector('[data-nodebraid-edge-path]')?.getAttribute('data-nodebraid-edge-path'),
            label: edge.querySelector('[data-nodebraid-edge-label]')?.textContent,
            arrows: edge.querySelectorAll('[data-nodebraid-edge-arrow]').length,
          };
        })()`),
          { path: 'orthogonal', label: 'Discover → compose', arrows: 1 },
        );
      });
      await step('Drag Compose output Port onto Ship input Port to create a Bezier Edge', async () => {
        await connectPorts('connecting');
        await metrics({ revision: '2', nodes: '3', edges: '2' });
        assert.equal(await observe('document.querySelectorAll("[data-nodebraid-connection-preview]").length'), 0);
        assert.equal(await observe('document.querySelectorAll("[data-nodebraid-edge-id=example-edge-1]").length'), 1);
      });
      await step('Repeat the same connection and select each separate parallel path with native input', async () => {
        await connectPorts('parallel-connecting');
        await metrics({ revision: '3', nodes: '3', edges: '3' });
        const paths = await observe<string[]>(`Array.from(document.querySelectorAll(
          '[data-nodebraid-edge-id="example-edge-1"] [data-nodebraid-edge-path], [data-nodebraid-edge-id="example-edge-2"] [data-nodebraid-edge-path]'), path => path.getAttribute('d'))`);
        assert.equal(paths.length, 2);
        assert.equal(new Set(paths).size, 2);
        for (const id of ['example-edge-1', 'example-edge-2']) {
          const point = await observe<{ x: number; y: number }>(`(() => {
            const path = document.querySelector('[data-nodebraid-edge-id="${id}"] [data-nodebraid-edge-path]');
            if (!(path instanceof SVGPathElement)) throw new Error('Missing readable Edge path.');
            const local = path.getPointAtLength(path.getTotalLength() / 2);
            const matrix = path.getScreenCTM();
            if (!matrix) throw new Error('Missing Edge screen mapping.');
            const screen = new DOMPoint(local.x, local.y).matrixTransform(matrix);
            return {x: screen.x, y: screen.y};
          })()`);
          await sendPage('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, buttons: 0 });
          await sendPage('Input.dispatchMouseEvent', {
            type: 'mousePressed',
            ...point,
            button: 'left',
            buttons: 1,
            clickCount: 1,
          });
          await sendPage('Input.dispatchMouseEvent', {
            type: 'mouseReleased',
            ...point,
            button: 'left',
            buttons: 0,
            clickCount: 1,
          });
          await metrics({ revision: '3', selection: id });
          await capture(`selected-${id}`);
        }
      });
      await step('Reject a third connection and restore capacity with Undo', async () => {
        await connectPorts('full-input', 'invalid');
        await metrics({ revision: '3', edges: '3' });
        assert.equal(
          await observe(`document.querySelector('[data-connection-feedback="rejected"]')?.textContent`),
          'This input already has two connections.',
        );
        await capture('connection-rejected');
        await control('Undo');
        await metrics({ revision: '4', edges: '2' });
        await connectPorts('capacity-restored');
        await metrics({ revision: '5', edges: '3' });
      });
    } else if (scene.id === 'node-authoring') {
      const createdId = 'example-node-1';
      const label = () =>
        observe<string | null>(
          `document.querySelector('[data-nodebraid-node-id="${createdId}"] [data-example-node-label]')?.textContent ?? null`,
        );
      const placeAt = async (x: number, y: number) => {
        await run(['scrollintoview', '[aria-label="Place node"]']);
        await control('Place node');
        await run(['wait', '[data-example-placement="waiting"]']);
        await run(['scrollintoview', '.canvas-target']);
        const point = await observe<{ x: number; y: number }>(`(() => {
          const bounds = document.querySelector('.canvas-target').getBoundingClientRect();
          return {x: bounds.left + ${x}, y: bounds.top + ${y}};
        })()`);
        await sendPage('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, buttons: 0 });
        await sendPage('Input.dispatchMouseEvent', {
          type: 'mousePressed',
          ...point,
          button: 'left',
          buttons: 1,
          clickCount: 1,
        });
        await sendPage('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          ...point,
          button: 'left',
          buttons: 0,
          clickCount: 1,
        });
      };
      await step('Select a generic type and place one custom SVG Node using a native click', async () => {
        await run(['select', '[aria-label="Node type"]', 'step']);
        await placeAt(300, 400);
        await metrics({ nodes: '4', revision: '2', selection: createdId });
        assert.equal(await label(), 'Card');
        assert.equal(
          await observe(`document.querySelector('[data-example-placement]').getAttribute('data-example-placement')`),
          'idle',
        );
        await capture('created');
      });
      await step('Apply application data once, then Undo and Redo that edit', async () => {
        await run(['fill', '[aria-label="Node label"]', 'Custom card']);
        await run(['fill', '[aria-label="Tags (JSON array)"]', '["saved","中文"]']);
        assert.equal(await label(), 'Card');
        await metrics({ revision: '2' });
        await control('Apply changes');
        await metrics({ revision: '3' });
        assert.equal(await label(), 'Custom card');
        await control('Undo');
        await metrics({ revision: '4' });
        assert.equal(await label(), 'Card');
        await control('Redo');
        await metrics({ revision: '5' });
        assert.equal(await label(), 'Custom card');
        await capture('edited');
      });
      await step('Create a second visual type and restore both types and edited data from a real file', async () => {
        await run(['select', '[aria-label="Node type"]', 'note']);
        await placeAt(520, 400);
        await metrics({ nodes: '5', revision: '6', selection: 'example-node-2' });
        assert.equal(
          await observe(`document.querySelectorAll('[data-nodebraid-node-id="example-node-2"] ellipse').length`),
          1,
        );
        assert.ok(client, 'Expected the owned browser connection.');
        const savedPath = join(directory, 'nodes.json');
        await downloadBrowserFile(client, run, '[aria-label="Export document"]', savedPath, browserContextId);
        const saved = JSON.parse(readFileSync(savedPath, 'utf8'));
        assert.deepEqual(JSON.parse(saved.nodes.find((node: { id: string }) => node.id === createdId).data), {
          label: 'Custom card',
          tags: ['saved', '中文'],
        });
        remember('nodes.json', 'snapshot');
        await run(['reload']);
        await run(['wait', '[data-example-status="ready"]']);
        await metrics({ nodes: '5', edges: '1', history: '— / —' });
        await control('Reset example');
        await metrics({ nodes: '3', revision: '1' });
        await run(['upload', '[aria-label="Document file"]', savedPath]);
        await metrics({ nodes: '5', edges: '1', history: '— / —' });
        assert.equal(await label(), 'Custom card');
        const restoredPath = join(directory, 'restored-nodes.json');
        await downloadBrowserFile(client, run, '[aria-label="Export document"]', restoredPath, browserContextId);
        assert.deepEqual(JSON.parse(readFileSync(restoredPath, 'utf8')), saved);
        remember('restored-nodes.json', 'snapshot');
      });
      await step('Edit the title in place and undo the committed change', async () => {
        await run(['scrollintoview', '.canvas-target']);
        await run(['dblclick', `[data-nodebraid-node-id="${createdId}"]`]);
        await run(['fill', '[aria-label="Edit node title"]', 'Inline card']);
        await capture('inline-title-draft');
        await run(['press', 'Enter']);
        assert.equal(await label(), 'Inline card');
        await capture('inline-title-applied');
        await control('Undo');
        assert.equal(await label(), 'Custom card');
      });
    } else if (scene.id === 'document-files') {
      const documentPath = join(directory, 'document.json');
      await step('Edit and download a real complete Document file', async () => {
        await run(['click', '[data-nodebraid-node-id="example-discover"]']);
        await shortcut('d');
        await metrics({ nodes: '4', revision: '2' });
        assert.ok(client, 'Expected the owned browser connection.');
        await downloadBrowserFile(client, run, '[aria-label="Export document"]', documentPath, browserContextId);
        const saved = JSON.parse(readFileSync(documentPath, 'utf8'));
        assert.equal(saved.type, 'nodebraid/document');
        assert.equal(saved.version, 2);
        assert.equal(saved.nodes.length, 4);
        assert.equal(saved.edges.length, 1);
        assert.equal('revision' in saved, false);
        remember('document.json', 'snapshot');
        await capture('exported');
      });
      await step('Reopen the application and upload the downloaded file', async () => {
        await run(['reload']);
        await run(['wait', '[data-example-status="ready"]']);
        await metrics({ nodes: '4', edges: '1', history: '— / —' });
        await capture('draft-restored-on-refresh');
        await control('Reset example');
        await metrics({ nodes: '3', revision: '1' });
        await run(['upload', '[aria-label="Document file"]', documentPath]);
        await metrics({ nodes: '4', edges: '1', history: '— / —' });
        assert.equal(await observe('document.querySelector("[aria-label=Undo]").disabled'), true);
        assert.equal(
          await observe('document.querySelectorAll("[data-nodebraid-node-id=example-duplicate-node-1]").length'),
          1,
        );
        const restored = join(directory, 'restored.json');
        assert.ok(client, 'Expected the owned browser connection.');
        await downloadBrowserFile(client, run, '[aria-label="Export document"]', restored, browserContextId);
        assert.deepEqual(JSON.parse(readFileSync(restored, 'utf8')), JSON.parse(readFileSync(documentPath, 'utf8')));
        remember('restored.json', 'snapshot');
        await capture('restored');
      });
      await step('Continue editing and Undo only the new edit', async () => {
        await run(['click', '[data-nodebraid-node-id="example-discover"]']);
        await shortcut('d');
        await metrics({ nodes: '5' });
        assert.equal(
          await observe('document.querySelectorAll("[data-nodebraid-node-id=example-duplicate-node-2]").length'),
          1,
        );
        await control('Undo');
        await metrics({ nodes: '4', history: '— / Redo' });
        assert.equal(
          await observe('document.querySelectorAll("[data-nodebraid-node-id=example-duplicate-node-1]").length'),
          1,
        );
        assert.equal(await observe('document.querySelector("[aria-label=Undo]").disabled'), true);
      });
      await step('Label a conditional edge and undo the edit', async () => {
        await run(['scrollintoview', '.canvas-target']);
        const edge = '[data-nodebraid-edge-id="example-initial-edge"]';
        const point = await observe<{ x: number; y: number }>(`(() => {
          const path=document.querySelector('${edge} [data-nodebraid-edge-path]');
          const midpoint=path.getPointAtLength(path.getTotalLength()/2).matrixTransform(path.getScreenCTM());
          return {x:midpoint.x,y:midpoint.y};
        })()`);
        await sendPage('Input.dispatchMouseEvent', {
          type: 'mousePressed',
          ...point,
          button: 'left',
          buttons: 1,
          clickCount: 1,
        });
        await sendPage('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          ...point,
          button: 'left',
          buttons: 0,
          clickCount: 1,
        });
        await metrics({ selection: 'example-initial-edge' });
        const text = () => observe(`document.querySelector('${edge} [data-nodebraid-edge-label]').textContent`);
        const before = await text();
        await run(['fill', '[aria-label="Edge label"]', 'If approved']);
        await run(['find', 'role', 'button', 'click', '--name', 'Apply label', '--exact']);
        assert.equal(await text(), 'If approved');
        await capture('edge-label-applied');
        await control('Undo');
        assert.equal(await text(), before);
      });
    } else {
      await step('Grant clipboard permission only to this isolated browser context', async () => {
        assert.ok(client && browserContextId, 'Expected the owned Clipboard browser context.');
        for (const name of ['clipboard-read', 'clipboard-write']) {
          logAction(`CDP Browser.setPermission ${name} granted ${browserContextId}`);
          await client.send('Browser.setPermission', {
            permission: { name },
            setting: 'granted',
            origin,
            embeddedOrigin: origin,
            browserContextId,
          });
        }
        assert.equal(
          await observe("navigator.permissions.query({name:'clipboard-read'}).then(permission => permission.state)"),
          'granted',
        );
      });
      await step('Copy Discover, paste it, and verify the resulting Canvas', async () => {
        await run(['click', '[data-nodebraid-node-id="example-discover"]']);
        await metrics({ selection: 'example-discover' });
        await shortcut('c');
        const clipboard = await observe<string>('navigator.clipboard.readText()');
        assert.ok(JSON.parse(clipboard).fragment, 'Native copy must produce an Examples Canvas Fragment envelope.');
        await shortcut('v');
        await metrics({ revision: '2', nodes: '4', edges: '1', selection: 'example-clipboard-node-1' });
      });
    }
    await capture('after');
  } catch (error) {
    failures.push(String(error));
    try {
      await capture('failure');
    } catch (captureError) {
      failures.push(`Failure capture: ${String(captureError)}`);
    }
  } finally {
    const recordingPath = join(directory, 'recording.mp4');
    if (recording) {
      try {
        await run(['record', 'stop']);
        const args = [
          '-n',
          '-i',
          recordingPath,
          '-map_metadata',
          '-1',
          '-vf',
          'setpts=15*PTS',
          '-r',
          '30',
          '-an',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          join(directory, 'review.mp4'),
        ];
        logAction(
          'REVIEW VIDEO: 15× slow playback of captured frames; not a performance measurement.\n$ ffmpeg -n -i "recording.mp4" -map_metadata -1 -vf "setpts=15*PTS" -r "30" -an -c:v "libx264" -pix_fmt "yuv420p" -movflags "+faststart" "review.mp4"',
        );
        const encoding = spawnSync('ffmpeg', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        assert.ifError(encoding.error);
        assert.equal(
          encoding.status,
          0,
          `Review video encoding failed (${encoding.status}): ${sanitizeEvidenceText((encoding.stderr ?? '').trim().slice(-400), privacy)}`,
        );
        remember('review.mp4', 'recording');
      } catch (error) {
        failures.push(`Recording: ${sanitizeEvidenceText(String(error), privacy)}`);
      }
    }
    rmSync(recordingPath, { force: true });
    client?.close();
    try {
      await run(['close']);
    } catch (error) {
      failures.push(`Cleanup: ${sanitizeEvidenceText(String(error), privacy)}`);
    } finally {
      rmSync(config, { force: true });
    }
    remember('actions.log', 'log');
  }
  if (failures.length) {
    result.status = 'failed';
    result.error = sanitizeEvidenceText(failures.join('\n'), privacy);
  }
  return result;
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
