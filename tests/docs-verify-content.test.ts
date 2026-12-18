import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  findUnpublishedPackageCommands,
  verifyDocumentationContent,
  type CapabilityGroup,
} from '../website/scripts/verify-content';

const fixtureCatalog: readonly CapabilityGroup[] = [
  {
    slug: 'foundations',
    title: 'Foundations',
    summary: { zh: '基础能力', en: 'Foundations' },
    modules: [
      {
        name: '@nodebraid/core',
        slug: 'core',
        summary: { zh: '核心入口', en: 'Core entry' },
      },
      {
        name: '@nodebraid/diagnostics',
        slug: 'diagnostics',
        summary: { zh: '诊断契约', en: 'Diagnostics contract' },
      },
    ],
  },
  {
    slug: 'interaction',
    title: 'Interaction',
    summary: { zh: '交互能力', en: 'Interaction' },
    modules: [
      {
        name: '@nodebraid/port-api',
        slug: 'port-api',
        summary: { zh: '端口契约', en: 'Port contract' },
      },
    ],
  },
];

function writeFile(root: string, relativePath: string, content: string): void {
  const fullPath = join(root, relativePath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content);
}

function createFixtureSite(): { root: string; websiteDir: string; packagesDir: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), 'nodebraid-docs-verify-'));
  const websiteDir = join(root, 'website');
  const packagesDir = join(root, 'packages');

  writeFile(packagesDir, 'core/package.json', JSON.stringify({ name: '@nodebraid/core' }));
  writeFile(packagesDir, 'diagnostics/package.json', JSON.stringify({ name: '@nodebraid/diagnostics' }));
  writeFile(packagesDir, 'port-api/package.json', JSON.stringify({ name: '@nodebraid/port-api' }));

  writeFile(
    websiteDir,
    'capabilities/index.md',
    '# 能力地图\n\n内核与权威模型。\n\n- [Foundations](/capabilities/foundations)\n- [Interaction](/capabilities/interaction)\n',
  );
  writeFile(
    websiteDir,
    'en/capabilities/index.md',
    '# Capability Map\n\nAuthoritative kernel model.\n\n- [Foundations](/en/capabilities/foundations)\n- [Interaction](/en/capabilities/interaction)\n',
  );
  writeFile(
    websiteDir,
    'capabilities/foundations.md',
    '# Foundations\n\n```@nodebraid/core``` see [`@nodebraid/core`](../modules/core)\n- [`@nodebraid/diagnostics`](/modules/diagnostics)\n',
  );
  writeFile(
    websiteDir,
    'en/capabilities/foundations.md',
    '# Foundations\n\n- [`@nodebraid/core`](/en/modules/core)\n- [`@nodebraid/diagnostics`](../modules/diagnostics)\n',
  );
  writeFile(
    websiteDir,
    'capabilities/interaction.md',
    '# Interaction\n\n- [`@nodebraid/port-api`](/modules/port-api)\n',
  );
  writeFile(
    websiteDir,
    'en/capabilities/interaction.md',
    '# Interaction\n\n- [`@nodebraid/port-api`](/en/modules/port-api)\n',
  );

  for (const slug of ['core', 'diagnostics', 'port-api']) {
    writeFile(
      websiteDir,
      `modules/${slug}.md`,
      `# ${slug}\n\n::: warning Package 尚未公开发布\n请从源码 checkout 使用 \`bun install\`。\n:::\n`,
    );
    writeFile(
      websiteDir,
      `en/modules/${slug}.md`,
      `# ${slug}\n\n::: warning Package is not publicly released\nUse \`bun install\` from a source checkout.\n:::\n\n\`\`\`markdown\n[Example only](/guide/quick-start)\n\`\`\`\n\n![diagram](/modules/diagram.png)\n`,
    );
  }

  return {
    root,
    websiteDir,
    packagesDir,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

async function expectRejectionMessage(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('Expected promise to reject.');
}

test('verifyDocumentationContent passes on the real repository website and valid fixtures', async () => {
  const realResult = await verifyDocumentationContent();
  expect(realResult.moduleCount).toBeGreaterThan(0);

  const fixture = createFixtureSite();
  try {
    const result = await verifyDocumentationContent({
      websiteDir: fixture.websiteDir,
      packagesDir: fixture.packagesDir,
      catalog: fixtureCatalog,
    });
    expect(result).toEqual({ moduleCount: 3 });
  } finally {
    fixture.cleanup();
  }
});

test('unpublished-package install detection covers all target package managers without false positives', () => {
  expect(findUnpublishedPackageCommands('bun add @nodebraid/core')).toEqual(['bun add @nodebraid/core']);
  expect(findUnpublishedPackageCommands('bun add -d @nodebraid/renderer-svg')).toEqual([
    'bun add @nodebraid/renderer-svg',
  ]);
  expect(findUnpublishedPackageCommands('npm install react @nodebraid/adapter-react')).toEqual([
    'npm install @nodebraid/adapter-react',
  ]);
  expect(findUnpublishedPackageCommands('npm i --save-dev "@nodebraid/kernel@0.1.0"')).toEqual([
    'npm i @nodebraid/kernel@0.1.0',
  ]);
  expect(findUnpublishedPackageCommands('pnpm add -D @nodebraid/plugin-clipboard')).toEqual([
    'pnpm add @nodebraid/plugin-clipboard',
  ]);
  expect(findUnpublishedPackageCommands('yarn add @nodebraid/port-api')).toEqual(['yarn add @nodebraid/port-api']);
  expect(findUnpublishedPackageCommands('bun add \\\n  @nodebraid/core')).toEqual(['bun add @nodebraid/core']);
  expect(findUnpublishedPackageCommands('Run bun add @nodebraid/core.')).toEqual(['bun add @nodebraid/core']);

  // Source-checkout guidance, shell comments, and sentence breaks must not trigger false positives
  const safeGuidance = [
    'bun install',
    'Run `bun install` in the checkout, then build `@nodebraid/core`.',
    'Run `npm install` in the checkout, then inspect `@nodebraid/core`.',
    'Run npm install. Then build @nodebraid/core.',
    'Run npm install, then inspect @nodebraid/core.',
    'npm install # install workspace deps for @nodebraid/core',
    'bun add react # peer dep for @nodebraid/adapter-react',
    "npm install && bun run --filter '@nodebraid/core' build",
    'pnpm install\nimport { createCanvasKernel } from "@nodebraid/core";',
    'yarn install',
    'bun add react',
  ].join('\n');
  expect(findUnpublishedPackageCommands(safeGuidance)).toEqual([]);
});

test('reports unpublished-package commands and missing /en link prefixes with distinct error messages', async () => {
  for (const [relativePath, content, expectedLink] of [
    [
      'en/modules/core.md',
      '# core\n\n::: warning Package is not publicly released\nSee [Foundations](/capabilities/foundations).\n:::\n',
      '/capabilities/foundations',
    ],
    [
      'en/modules/core.md',
      '# core\n\n::: warning Package is not publicly released\nSee [Status](/status.md) and [Roadmap](/roadmap?tab=1).\n:::\n',
      '/status',
    ],
    [
      'en/capabilities/foundations.md',
      '# Foundations\n\n- [`@nodebraid/core`](/en/modules/core)\n- [`@nodebraid/diagnostics`](../modules/diagnostics)\n- [Chinese Core](../../modules/core)\n',
      '/modules/core',
    ],
  ] as const) {
    const missingPrefixFixture = createFixtureSite();
    try {
      writeFile(missingPrefixFixture.websiteDir, relativePath, content);
      const message = await expectRejectionMessage(
        verifyDocumentationContent({
          websiteDir: missingPrefixFixture.websiteDir,
          packagesDir: missingPrefixFixture.packagesDir,
          catalog: fixtureCatalog,
        }),
      );
      expect(message).toContain('English documentation contains internal links missing the /en prefix:');
      expect(message).toContain(`${relativePath}: English internal link is missing the /en prefix (${expectedLink})`);
      expect(message).not.toContain('unpublished-package');
    } finally {
      missingPrefixFixture.cleanup();
    }
  }

  for (const command of [
    'bun add @nodebraid/diagnostics',
    'npm install @nodebraid/core',
    'npm i @nodebraid/port-api',
    'pnpm add @nodebraid/core',
    'yarn add @nodebraid/diagnostics',
  ]) {
    const commandFixture = createFixtureSite();
    try {
      writeFile(
        commandFixture.websiteDir,
        'modules/core.md',
        `# core\n\n::: warning Package 尚未公开发布\n\`\`\`bash\n${command}\n\`\`\`\n:::\n`,
      );
      const message = await expectRejectionMessage(
        verifyDocumentationContent({
          websiteDir: commandFixture.websiteDir,
          packagesDir: commandFixture.packagesDir,
          catalog: fixtureCatalog,
        }),
      );
      expect(message).toContain('Documentation contains unsafe unpublished-package install commands:');
      expect(message).toContain(`modules/core.md: ${command}`);
      expect(message).not.toContain('/en prefix');
    } finally {
      commandFixture.cleanup();
    }
  }
});

test('rejects capability index or capability group pages that omit catalog groups or modules', async () => {
  const missingZhGroup = createFixtureSite();
  try {
    writeFile(
      missingZhGroup.websiteDir,
      'capabilities/index.md',
      '# 能力地图\n\n内核与权威模型。\n\n- [Foundations](/capabilities/foundations)\n',
    );
    await expect(
      verifyDocumentationContent({
        websiteDir: missingZhGroup.websiteDir,
        packagesDir: missingZhGroup.packagesDir,
        catalog: fixtureCatalog,
      }),
    ).rejects.toThrow(/capabilities\/index\.md: missing link to capability group \/capabilities\/interaction/);
  } finally {
    missingZhGroup.cleanup();
  }

  const missingEnGroup = createFixtureSite();
  try {
    writeFile(
      missingEnGroup.websiteDir,
      'en/capabilities/index.md',
      '# Capability Map\n\nAuthoritative kernel model.\n\n- [Foundations](/en/capabilities/foundations)\n',
    );
    await expect(
      verifyDocumentationContent({
        websiteDir: missingEnGroup.websiteDir,
        packagesDir: missingEnGroup.packagesDir,
        catalog: fixtureCatalog,
      }),
    ).rejects.toThrow(/en\/capabilities\/index\.md: missing link to capability group \/en\/capabilities\/interaction/);
  } finally {
    missingEnGroup.cleanup();
  }

  const missingZhModule = createFixtureSite();
  try {
    writeFile(
      missingZhModule.websiteDir,
      'capabilities/foundations.md',
      '# Foundations\n\n- [`@nodebraid/core`](../modules/core)\n```markdown\n[`@nodebraid/diagnostics`](/modules/diagnostics)\n```\n',
    );
    await expect(
      verifyDocumentationContent({
        websiteDir: missingZhModule.websiteDir,
        packagesDir: missingZhModule.packagesDir,
        catalog: fixtureCatalog,
      }),
    ).rejects.toThrow(
      /capabilities\/foundations\.md: missing link to module @nodebraid\/diagnostics \(\/modules\/diagnostics\)/,
    );
  } finally {
    missingZhModule.cleanup();
  }

  const missingEnModule = createFixtureSite();
  try {
    writeFile(
      missingEnModule.websiteDir,
      'en/capabilities/interaction.md',
      '# Interaction\n\n![@nodebraid/port-api](/en/modules/port-api)\n[External](https://example.com/en/modules/port-api)\n[ProtocolRelative](//en/modules/port-api)\n',
    );
    await expect(
      verifyDocumentationContent({
        websiteDir: missingEnModule.websiteDir,
        packagesDir: missingEnModule.packagesDir,
        catalog: fixtureCatalog,
      }),
    ).rejects.toThrow(
      /en\/capabilities\/interaction\.md: missing link to module @nodebraid\/port-api \(\/en\/modules\/port-api\)/,
    );
  } finally {
    missingEnModule.cleanup();
  }
});
