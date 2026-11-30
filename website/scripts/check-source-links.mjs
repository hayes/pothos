#!/usr/bin/env node
// Fails on links that only work from some URLs. Runs on the source files, so it needs no build.
//
// - Docs pages (website/content/**/*.mdx): links must be absolute (`/docs/...`), a full URL, or
//   `#anchor`. The static site serves pages with a trailing slash and dev/Vercel serve them
//   without one, so a relative link like `./objects` resolves differently on each.
// - READMEs (root, packages/*, examples/*): links must be a full URL or `#anchor`. They are read on
//   GitHub and npm, where neither relative docs links nor `/docs/...` paths resolve.
//
// Usage: node website/scripts/check-source-links.mjs (from anywhere in the repo)

import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const FULL_URL = /^[a-z][a-z\d+.-]*:/i;

async function files(dir, test) {
  const entries = await readdir(join(root, dir), { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && test(entry.name))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    .filter((file) => !file.split(/[\\/]/).includes('node_modules'));
}

async function readmes() {
  const found = ['README.md'];
  for (const dir of ['packages', 'examples']) {
    for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
      if (entry.isDirectory()) {
        found.push(join(dir, entry.name, 'README.md'));
      }
    }
  }
  const existing = [];
  for (const file of found) {
    try {
      await readFile(join(root, file));
      existing.push(file);
    } catch {}
  }
  return existing;
}

// Link targets in markdown and JSX, skipping fenced code blocks and inline code.
function* linkTargets(source) {
  const lines = source.split('\n');
  let fence = null;
  for (const [index, rawLine] of lines.entries()) {
    const fenceMatch = rawLine.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) {
        fence = null;
      }
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      continue;
    }
    const line = rawLine.replace(/`[^`]*`/g, '');
    const patterns = [
      /\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g, // [text](target) and ![alt](target)
      /^\s*\[[^\]]+\]:\s*<?(\S+?)>?(?:\s|$)/g, // [ref]: target
      /\b(?:href|src)=["']([^"']+)["']/g, // href="target" in JSX/HTML
    ];
    for (const pattern of patterns) {
      for (const match of line.matchAll(pattern)) {
        yield { line: index + 1, target: match[1] };
      }
    }
  }
}

const failures = [];

async function check(file, isAllowed, hint) {
  const source = await readFile(join(root, file), 'utf8');
  for (const { line, target } of linkTargets(source)) {
    if (!isAllowed(target)) {
      failures.push(`${file}:${line}: ${target} (${hint})`);
    }
  }
}

const docs = await files('website/content', (name) => name.endsWith('.mdx'));
for (const file of docs) {
  await check(
    file,
    (target) => FULL_URL.test(target) || target.startsWith('/') || target.startsWith('#'),
    'use an absolute /docs/... path',
  );
}

const readmeFiles = await readmes();
for (const file of readmeFiles) {
  await check(
    file,
    (target) => FULL_URL.test(target) || target.startsWith('#'),
    'use a full https://pothos-graphql.dev/... URL; READMEs are also read on GitHub and npm',
  );
}

if (failures.length > 0) {
  console.error(`Links that only resolve from some URLs:\n${failures.join('\n')}`);
  process.exit(1);
}
console.log(`Passed: links in ${docs.length} docs pages and ${readmeFiles.length} READMEs.`);
