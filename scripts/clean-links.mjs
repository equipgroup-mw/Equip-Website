#!/usr/bin/env node
/* clean-links.mjs — one-off tool that rewrites internal ".html" links to the
   clean URLs Cloudflare Pages serves, so visitors (and Google) never hit the
   .html -> clean URL redirect.

     contact.html              ->  contact
     /services/data-division.html#item-x  ->  /services/data-division#item-x
     ../work.html?service=a    ->  ../work?service=a
     updates/index.html#a      ->  updates/#a
     /index.html  ./index.html ->  /   ./

   Usage (from the repo root):
     node scripts/clean-links.mjs            dry run: lists every change, writes nothing
     node scripts/clean-links.mjs --write    applies the changes

   It only touches whole quoted strings that look like a path ending in .html
   (href="…", 'contact.html', "link": "work.html"). It leaves alone:
     - external URLs (https://…, //…)
     - anything under partials/ (those are fetched as files, not visited)
     - 404.html, and the scripts/ folder (build.mjs is maintained by hand)
     - node_modules, .git, and generated folders (they are rebuilt anyway)
   Review the dry run, then run with --write and check `git diff`. */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRITE = process.argv.includes('--write');
const targetArg = process.argv.slice(2).find(a => !a.startsWith('--'));
const START = targetArg ? path.resolve(targetArg) : REPO;

const SKIP_DIRS = new Set(['node_modules', '.git', 'scripts', 'case-studies', 'articles', 'portal']);
const SKIP_DIRS_REL = new Set(['updates/podcasts', 'updates/webinars', 'updates/opportunities']);
const EXTS = new Set(['.html', '.js', '.mjs', '.json']);
const SKIP_FILES = new Set(['package-lock.json', 'package.json', 'sitemap.xml']);
const SKIP_BASENAMES = new Set(['404.html']);

/* A whole quoted string: opening quote, a path with no spaces/quotes/angle
   brackets ending in .html, optional ?query and #hash, the same closing quote. */
const RE = /(["'`])([^"'`\s<>]*?\.html)([?#][^"'`\s<>]*)?\1/g;

function clean(p) {
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(p)) return null;      // external / mailto: / data:
  if (/(^|\/)partials\//.test(p)) return null;                   // fetched as a file
  const base = p.split('/').pop();
  if (SKIP_BASENAMES.has(base) || base === '.html') return null;
  if (base === 'index.html') {
    const dir = p.slice(0, -'index.html'.length);
    return dir === '' ? './' : dir;
  }
  return p.slice(0, -'.html'.length);
}

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    const rel = path.relative(REPO, full).split(path.sep).join('/');
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name) || SKIP_DIRS_REL.has(rel)) continue;
      walk(full, out);
    } else if (EXTS.has(path.extname(e.name)) && !SKIP_FILES.has(e.name)) {
      out.push(full);
    }
  }
}

const files = [];
walk(START, files);
let total = 0;
let touched = 0;

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  const lines = [];
  const next = src.replace(RE, (whole, q, p, tail = '') => {
    const c = clean(p);
    if (c == null) return whole;
    const out = q + c + tail + q;
    lines.push(`    ${whole}  ->  ${out}`);
    return out;
  });
  if (!lines.length) continue;
  touched++;
  total += lines.length;
  console.log(`${path.relative(REPO, file)}  (${lines.length})`);
  for (const l of [...new Set(lines)]) console.log(l);
  if (WRITE) fs.writeFileSync(file, next);
}

console.log(`\n${total} link(s) in ${touched} file(s) ${WRITE ? 'rewritten.' : 'would change. Run again with --write to apply.'}`);
