#!/usr/bin/env node
/**
 * Internal broken-link checker for the Hook-Hasp docs site.
 *
 * Scans every .md / .mdx file under src/content/docs/ and reports any
 * relative Markdown links that point to pages not present in the content
 * tree. Exits 0 if all links resolve, 1 if any are broken.
 *
 * Usage:
 *   node scripts/link-check.mjs
 *   npm run link-check           (alias defined in package.json)
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname, dirname, resolve } from 'node:path';

const CONTENT_ROOT = new URL('../src/content/docs', import.meta.url).pathname;

function walk(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const mdFiles = walk(CONTENT_ROOT).filter((f) =>
  ['.md', '.mdx'].includes(extname(f))
);

// Build a set of known page slugs (relative to CONTENT_ROOT, without extension).
const knownSlugs = new Set(
  mdFiles.map((f) =>
    f.slice(CONTENT_ROOT.length).replace(/\.(mdx?)$/, '').replace(/\/index$/, '/')
  )
);

let broken = 0;

for (const file of mdFiles) {
  const content = readFileSync(file, 'utf8');
  const relativePath = file.slice(CONTENT_ROOT.length);

  // Extract Markdown links: [text](/path/to/page/) and [text](./relative)
  const linkRegex = /\[([^\]]*)\]\(([^)]+)\)/g;
  let match;

  while ((match = linkRegex.exec(content)) !== null) {
    const href = match[2];

    // Skip external URLs, anchors-only, and email links.
    if (/^https?:\/\/|^mailto:|^#/.test(href)) continue;

    // Strip query strings and anchors for the slug check.
    const cleanHref = href.split('?')[0].split('#')[0];

    // Convert to an absolute slug for lookup.
    let slug;
    if (cleanHref.startsWith('/')) {
      slug = cleanHref.replace(/\/$/, '') || '/';
    } else {
      const base = dirname(relativePath);
      slug = resolve(base, cleanHref).replace(/\/$/, '') || '/';
    }

    // Check if the slug is known (index pages are stored as '/').
    const candidateSlugs = [slug, slug + '/index', slug.replace(/\/$/, '')];
    const found = candidateSlugs.some((s) => knownSlugs.has(s));

    if (!found) {
      console.error(`BROKEN LINK in ${relativePath}: ${href} → ${slug}`);
      broken++;
    }
  }
}

if (broken === 0) {
  console.log(`✅  All internal links resolve (${mdFiles.length} files checked).`);
  process.exit(0);
} else {
  console.error(`\n❌  ${broken} broken link(s) found.`);
  process.exit(1);
}
