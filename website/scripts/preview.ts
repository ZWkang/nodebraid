import { extname, resolve, sep } from 'node:path';

const base = '/nodebraid/';

export function createDocsPreviewHandler(root: string): (request: Request) => Promise<Response> {
  const normalizedRoot = resolve(root);
  const rootPrefix = `${normalizedRoot}${sep}`;

  async function notFound(): Promise<Response> {
    const page = Bun.file(resolve(normalizedRoot, '404.html'));
    return new Response((await page.exists()) ? page : 'Documentation page not found.', { status: 404 });
  }

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (url.pathname === '/nodebraid') return Response.redirect(`${url.origin}${base}`, 308);
    if (url.pathname === '/') return Response.redirect(`${url.origin}${base}`, 308);
    if (!url.pathname.startsWith(base)) return notFound();

    let relativePath: string;
    try {
      relativePath = decodeURIComponent(url.pathname.slice(base.length));
    } catch {
      return new Response('Invalid documentation path.', { status: 400 });
    }
    if (relativePath.includes('\0')) {
      return new Response('Invalid documentation path.', { status: 400 });
    }

    const candidates = relativePath.endsWith('/')
      ? [resolve(normalizedRoot, relativePath, 'index.html')]
      : extname(relativePath)
        ? [resolve(normalizedRoot, relativePath)]
        : [resolve(normalizedRoot, `${relativePath}.html`), resolve(normalizedRoot, relativePath, 'index.html')];

    for (const candidate of candidates) {
      if (candidate !== normalizedRoot && !candidate.startsWith(rootPrefix)) {
        return new Response('Invalid documentation path.', { status: 400 });
      }
      const file = Bun.file(candidate);
      if (await file.exists()) return new Response(file);
    }
    return notFound();
  };
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, '../.vitepress/dist');
  const index = Bun.file(resolve(root, 'index.html'));

  if (!(await index.exists())) {
    throw new Error('Documentation build not found. Run "bun run docs:build" before previewing.');
  }

  const server = Bun.serve({
    hostname: process.env.NODEBRAID_DOCS_PREVIEW_HOST ?? '127.0.0.1',
    port: Number(process.env.NODEBRAID_DOCS_PREVIEW_PORT ?? '4173'),
    fetch: createDocsPreviewHandler(root),
  });

  console.log(`Documentation preview: ${server.url.origin}${base}`);
}
