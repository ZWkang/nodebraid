import assert from 'node:assert/strict';

export type PageCdpSend = (method: string, params?: Readonly<Record<string, unknown>>) => Promise<unknown>;

interface AgentBrowserJson<Result> {
  readonly success: boolean;
  readonly data: Readonly<{ result: Result }> | null;
  readonly error: unknown;
}

export function createAgentBrowserRunner(
  agentBrowser: string,
  repositoryRoot: string,
  session: string,
): (arguments_: readonly string[]) => Promise<string> {
  return async (arguments_) => {
    const child = Bun.spawn([agentBrowser, '--session', session, ...arguments_], {
      cwd: repositoryRoot,
      env: processEnv(),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    assert.equal(exitCode, 0, stderr || stdout);
    return stdout.trim();
  };
}

export async function evaluateBrowser<Result>(
  runAgentBrowser: (arguments_: readonly string[]) => Promise<string>,
  expression: string,
): Promise<Result> {
  const output = await runAgentBrowser(['eval', '--json', expression]);
  const response = JSON.parse(output) as AgentBrowserJson<Result>;
  assert.equal(response.success, true, JSON.stringify(response.error));
  assert.ok(response.data, 'Expected agent-browser eval result payload.');
  return response.data.result;
}

export async function withPageCdp(
  runAgentBrowser: (arguments_: readonly string[]) => Promise<string>,
  origin: string,
  run: (send: PageCdpSend) => Promise<void>,
): Promise<void> {
  const cdpOutput = await runAgentBrowser(['get', 'cdp-url', '--json']);
  const cdpResponse = JSON.parse(cdpOutput) as Readonly<{
    success: boolean;
    data: Readonly<{ cdpUrl: string }> | null;
    error: unknown;
  }>;
  assert.equal(cdpResponse.success, true, JSON.stringify(cdpResponse.error));
  const cdpUrl = cdpResponse.data?.cdpUrl;
  assert.ok(cdpUrl);
  const socket = new WebSocket(cdpUrl);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true });
    socket.addEventListener('error', () => reject(new Error('Failed to connect to agent-browser CDP.')), {
      once: true,
    });
  });
  let nextId = 1;
  const pending = new Map<number, Readonly<{ resolve: (result: unknown) => void; reject: (error: Error) => void }>>();
  socket.addEventListener('message', (event) => {
    if (typeof event.data !== 'string') return;
    const message = JSON.parse(event.data) as Readonly<{
      id?: number;
      result?: unknown;
      error?: Readonly<{ message?: string }>;
    }>;
    if (message.id === undefined) return;
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message ?? 'CDP command failed.'));
    else waiter.resolve(message.result);
  });
  const send = (
    method: string,
    params: Readonly<Record<string, unknown>> = {},
    sessionId?: string,
  ): Promise<unknown> => {
    const id = nextId;
    nextId += 1;
    const result = new Promise<unknown>((resolve, reject) => pending.set(id, { resolve, reject }));
    socket.send(JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) }));
    return result;
  };
  try {
    const targetResult = (await send('Target.getTargets')) as Readonly<{
      targetInfos: readonly Readonly<{ targetId: string; type: string; url: string }>[];
    }>;
    const page = targetResult.targetInfos.find(
      (targetInfo) => targetInfo.type === 'page' && targetInfo.url.startsWith(origin),
    );
    assert.ok(page, 'Expected the browser-test page CDP target.');
    const attachment = (await send('Target.attachToTarget', {
      targetId: page.targetId,
      flatten: true,
    })) as Readonly<{ sessionId: string }>;
    const pageSession = attachment.sessionId;
    await run((method, params = {}) => send(method, params, pageSession));
  } finally {
    socket.close();
  }
}

function processEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}
