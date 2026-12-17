import { posix, resolve } from 'node:path';

import { capabilityGroups, type CapabilityGroup } from '../.vitepress/module-catalog.mjs';
import { tokenizeForSearch } from '../.vitepress/search.mjs';

export type { CapabilityGroup };

export interface VerifyDocumentationOptions {
  readonly websiteDir?: string;
  readonly packagesDir?: string;
  readonly catalog?: readonly CapabilityGroup[];
}

export interface VerifyDocumentationResult {
  readonly moduleCount: number;
}

const installCommandPattern = /\b(bun[ \t]+add|npm[ \t]+(?:install|i)|pnpm[ \t]+add|yarn[ \t]+add)\b/g;
const nodebraidPackageTokenPattern = /^['"]?(@nodebraid\/[a-z0-9._-]+(?:@[^\s'"]+)?)['"]?[.,:;!?]?$/i;
const englishMissingPrefixPattern = /\]\(<?\/(?:guide|modules|capabilities|status|roadmap)(?:[/#)>\s]|$)/;
const markdownLinkPattern = /(!?)\[[^\]\n]*\]\(([^)\n]+)\)/g;

export function findUnpublishedPackageCommands(content: string): string[] {
  const normalized = content.replace(/\\\r?\n/g, ' ');
  const found: string[] = [];
  for (const match of normalized.matchAll(installCommandPattern)) {
    const command = match[1]!;
    const afterStart = (match.index ?? 0) + match[0].length;
    const remainder = normalized.slice(afterStart);
    const stopIndex = remainder.search(/[\r\n`;|&)\]<]/);
    const segment = stopIndex === -1 ? remainder : remainder.slice(0, stopIndex);
    for (const token of segment.trim().split(/\s+/)) {
      const pkgMatch = nodebraidPackageTokenPattern.exec(token);
      if (pkgMatch) {
        found.push(`${command} ${pkgMatch[1]}`);
      }
    }
  }
  return found;
}

function stripFencedCodeBlocks(content: string): string {
  const lines = content.split(/\r?\n/);
  const output: string[] = [];
  let fence: { char: string; length: number } | undefined;
  for (const line of lines) {
    const match = /^\s*(`{3,}|~{3,})/.exec(line);
    if (match) {
      const marker = match[1]!;
      const char = marker[0]!;
      if (!fence) {
        fence = { char, length: marker.length };
        continue;
      }
      if (fence.char === char && marker.length >= fence.length && /^\s*(`{3,}|~{3,})\s*$/.test(line)) {
        fence = undefined;
        continue;
      }
    }
    if (!fence) output.push(line);
  }
  return output.join('\n');
}

function extractResolvedInternalLinks(pagePath: string, content: string): Set<string> {
  const links = new Set<string>();
  const baseDir = `/${posix.dirname(pagePath.replace(/\\/g, '/'))}`;
  const prose = stripFencedCodeBlocks(content);
  for (const match of prose.matchAll(markdownLinkPattern)) {
    if (match[1] === '!') continue;
    let rawTarget = match[2]!.trim();
    if (!rawTarget) continue;
    if (rawTarget.startsWith('<')) {
      const closeIndex = rawTarget.indexOf('>');
      if (closeIndex === -1) continue;
      rawTarget = rawTarget.slice(1, closeIndex).trim();
    } else {
      rawTarget = rawTarget.split(/\s+/)[0] ?? '';
    }
    if (!rawTarget || rawTarget.startsWith('#') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawTarget)) continue;
    const withoutQueryOrHash = rawTarget.split(/[?#]/)[0] ?? '';
    if (!withoutQueryOrHash) continue;
    const resolved = withoutQueryOrHash.startsWith('/')
      ? posix.normalize(withoutQueryOrHash)
      : posix.resolve(baseDir, withoutQueryOrHash);
    const cleaned = resolved.replace(/\.(?:md|html)$/, '').replace(/\/+$/, '') || '/';
    links.add(cleaned);
  }
  return links;
}

export async function verifyDocumentationContent(
  options: VerifyDocumentationOptions = {},
): Promise<VerifyDocumentationResult> {
  const websiteDir = resolve(options.websiteDir ?? 'website');
  const packagesDir = resolve(options.packagesDir ?? 'packages');
  const catalog = options.catalog ?? capabilityGroups;
  const catalogModules = catalog.flatMap((group) => group.modules);

  const unpublishedPackageCommands: string[] = [];
  const missingEnglishLinkPrefixes: string[] = [];
  const pagePaths: string[] = [];
  let searchCorpus = '';

  for await (const rawPath of new Bun.Glob('**/*.md').scan({ cwd: websiteDir, onlyFiles: true })) {
    const path = rawPath.replace(/\\/g, '/');
    pagePaths.push(path);
    const content = await Bun.file(resolve(websiteDir, path)).text();
    searchCorpus += `\n${content}`;
    for (const command of findUnpublishedPackageCommands(content)) {
      unpublishedPackageCommands.push(`${path}: ${command}`);
    }
    if (path.startsWith('en/') && englishMissingPrefixPattern.test(content)) {
      missingEnglishLinkPrefixes.push(`${path}: English internal link is missing the /en prefix`);
    }
  }

  const rootPages = pagePaths.filter((path) => !path.startsWith('en/')).sort();
  const englishPages = pagePaths
    .filter((path) => path.startsWith('en/'))
    .map((path) => path.slice(3))
    .sort();
  if (JSON.stringify(rootPages) !== JSON.stringify(englishPages)) {
    throw new Error(
      `English locale pages do not match the default locale.\nDefault: ${rootPages.join(', ')}\nEnglish: ${englishPages.join(', ')}`,
    );
  }

  const indexedTerms = new Set(tokenizeForSearch(searchCorpus));
  for (const query of ['内核', '权威', 'kernel', 'authoritative']) {
    const queryTerms = tokenizeForSearch(query);
    if (queryTerms.length === 0 || queryTerms.some((term) => !indexedTerms.has(term))) {
      throw new Error(`Chinese search tokenization cannot match the required query: ${query}`);
    }
  }

  if (unpublishedPackageCommands.length > 0) {
    throw new Error(
      `Documentation contains unsafe unpublished-package install commands:\n${unpublishedPackageCommands.join('\n')}`,
    );
  }

  if (missingEnglishLinkPrefixes.length > 0) {
    throw new Error(
      `English documentation contains internal links missing the /en prefix:\n${missingEnglishLinkPrefixes.join('\n')}`,
    );
  }

  const workspacePackages: string[] = [];
  for await (const path of new Bun.Glob('*/package.json').scan({ cwd: packagesDir, onlyFiles: true })) {
    const manifest = await Bun.file(resolve(packagesDir, path)).json();
    workspacePackages.push(manifest.name as string);
  }

  const catalogPackages = catalogModules.map((module) => module.name).sort();
  workspacePackages.sort();
  if (JSON.stringify(catalogPackages) !== JSON.stringify(workspacePackages)) {
    throw new Error(
      `Documentation module catalog does not match workspace packages.\nCatalog: ${catalogPackages.join(', ')}\nWorkspace: ${workspacePackages.join(', ')}`,
    );
  }

  const capabilitiesIndexFile = Bun.file(resolve(websiteDir, 'capabilities/index.md'));
  if (!(await capabilitiesIndexFile.exists())) {
    throw new Error('Missing capability index page: capabilities/index.md');
  }
  const englishCapabilitiesIndexFile = Bun.file(resolve(websiteDir, 'en/capabilities/index.md'));
  if (!(await englishCapabilitiesIndexFile.exists())) {
    throw new Error('Missing English capability index page: en/capabilities/index.md');
  }

  const capabilityIndexLinks = extractResolvedInternalLinks(
    'capabilities/index.md',
    await capabilitiesIndexFile.text(),
  );
  const englishCapabilityIndexLinks = extractResolvedInternalLinks(
    'en/capabilities/index.md',
    await englishCapabilitiesIndexFile.text(),
  );
  const missingCapabilityCoverage: string[] = [];

  for (const group of catalog) {
    if (!capabilityIndexLinks.has(`/capabilities/${group.slug}`)) {
      missingCapabilityCoverage.push(
        `capabilities/index.md: missing link to capability group /capabilities/${group.slug}`,
      );
    }
    if (!englishCapabilityIndexLinks.has(`/en/capabilities/${group.slug}`)) {
      missingCapabilityCoverage.push(
        `en/capabilities/index.md: missing link to capability group /en/capabilities/${group.slug}`,
      );
    }

    const capabilityPage = Bun.file(resolve(websiteDir, `capabilities/${group.slug}.md`));
    if (!(await capabilityPage.exists())) throw new Error(`Missing capability page: ${group.slug}`);
    const capabilityLinks = extractResolvedInternalLinks(`capabilities/${group.slug}.md`, await capabilityPage.text());

    const englishCapabilityPage = Bun.file(resolve(websiteDir, `en/capabilities/${group.slug}.md`));
    if (!(await englishCapabilityPage.exists())) throw new Error(`Missing English capability page: ${group.slug}`);
    const englishCapabilityLinks = extractResolvedInternalLinks(
      `en/capabilities/${group.slug}.md`,
      await englishCapabilityPage.text(),
    );

    for (const module of group.modules) {
      if (!capabilityLinks.has(`/modules/${module.slug}`)) {
        missingCapabilityCoverage.push(
          `capabilities/${group.slug}.md: missing link to module ${module.name} (/modules/${module.slug})`,
        );
      }
      if (!englishCapabilityLinks.has(`/en/modules/${module.slug}`)) {
        missingCapabilityCoverage.push(
          `en/capabilities/${group.slug}.md: missing link to module ${module.name} (/en/modules/${module.slug})`,
        );
      }

      const modulePage = Bun.file(resolve(websiteDir, `modules/${module.slug}.md`));
      if (!(await modulePage.exists())) throw new Error(`Missing module page: ${module.name}`);
      const moduleContent = await modulePage.text();
      if (!moduleContent.includes('::: warning Package 尚未公开发布')) {
        throw new Error(`Module page is missing the unpublished-package warning: ${module.name}`);
      }
      const englishModulePage = Bun.file(resolve(websiteDir, `en/modules/${module.slug}.md`));
      if (!(await englishModulePage.exists())) throw new Error(`Missing English module page: ${module.name}`);
      const englishModuleContent = await englishModulePage.text();
      if (!englishModuleContent.includes('::: warning Package is not publicly released')) {
        throw new Error(`English module page is missing the unpublished-package warning: ${module.name}`);
      }
    }
  }

  if (missingCapabilityCoverage.length > 0) {
    throw new Error(
      `Documentation capability pages are missing required catalog links:\n${missingCapabilityCoverage.join('\n')}`,
    );
  }

  return { moduleCount: catalogModules.length };
}

if (import.meta.main) {
  const { moduleCount } = await verifyDocumentationContent();
  console.log(`documentation content verified (${moduleCount} modules)`);
}
