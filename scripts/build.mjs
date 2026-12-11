#!/usr/bin/env node
/* ============================================================================
   scripts/build.mjs  —  static page generator for the EQUIP site

   WHY
   Search engines can't index "?id=..." template pages or "#..." popups as
   separate pages. This script turns the JSON files in /data into real HTML
   files with their own URL, <title>, description, canonical link, social
   preview tags and structured data, so the site stays 100% static but every
   case study, article, podcast, webinar and opportunity is indexable.

   WHAT IT GENERATES (all gitignored, rebuilt on every deploy)
     case-studies/<id>/index.html          from data/case-studies.json
     articles/<id>/index.html              from data/articles.json
     updates/podcasts/<id>/index.html      from data/updates.json (podcastSeries)
     updates/webinars/<id>/index.html      from data/updates.json (type webinar)
     updates/opportunities/<id>/index.html from data/updates.json (type opportunity)
     sitemap.xml                           every public page

   HOW TO RUN
     node scripts/build.mjs                (no dependencies, Node 18+)
     SITE_URL=https://example.com node scripts/build.mjs   (override the domain)

   HOW IT WORKS
   The page body is produced by the SAME render functions the browser used
   (js/case-studies.js, js/articles.js), so the look stays defined in one
   place. This script only adds the <head> (SEO tags) and the page shell.
   ============================================================================ */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* The production domain. Canonical links, social tags and the sitemap always
   point here, even on *.pages.dev preview deployments (that is what stops the
   preview copy competing with the real site in search results). */
const SITE_URL = (process.env.SITE_URL || 'https://www.equipgroup.co').replace(/\/+$/, '');
const SITE_NAME = 'Equip Group';

/* Share image used when a page's own image is missing or in a format social
   networks can't read (e.g. .avif). */
const DEFAULT_OG_IMAGE = 'assets/images/hero-home.jpg';
const HERO_UPDATES = 'assets/images/hero-updates.avif';

/* Hand-written pages that belong in the sitemap, as the clean URLs Cloudflare
   Pages serves (it drops ".html" and turns "folder/index.html" into "folder/").
   Add a line here when you add a page. Timeline/test pages are left out. */
const STATIC_PAGES = [
  '/',
  '/about',
  '/contact',
  '/work',
  '/updates/',
  '/services/business-development',
  '/services/research-project-management',
  '/services/data-division'
];

/* Folders this script owns. They are deleted and recreated on every build, so
   never put hand-written files in them. */
const GENERATED_DIRS = [
  'case-studies',
  'articles',
  'updates/podcasts',
  'updates/webinars',
  'updates/opportunities',
  'portal',
  'assets/share'
];

const SERVICES = {
  'business-development': { name: 'Business Development', page: 'services/business-development' },
  'research-project-management': { name: 'Research & Project Management', page: 'services/research-project-management' },
  'data-division': { name: 'Data Division', page: 'services/data-division' }
};

/* ------------------------------------------------------------------ helpers */

const warnings = [];
const warn = (msg) => warnings.push(msg);
const written = [];
const sitemap = []; // { loc, lastmod? }

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(REPO, rel), 'utf8'));
const fileExists = (rel) => !!rel && fs.existsSync(path.join(REPO, rel));

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function plain(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
}

/* Meta descriptions read best under ~160 characters, cut at a word. */
function clip(text, max = 158) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return (sp > 80 ? cut.slice(0, sp) : cut).replace(/[\s,;:.\-–—]+$/, '') + '…';
}

const absUrl = (urlPath) => SITE_URL + '/' + String(urlPath).replace(/^\/+/, '');
const absAsset = (rel) => SITE_URL + '/' + encodeURI(String(rel).replace(/^\/+/, ''));

/* JSON for a <script type="application/ld+json"> block; "<" is escaped so
   content can never close the script tag early. */
const ldJson = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c');

function checkId(kind, id, seen) {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(String(id || ''))) {
    throw new Error(`[build] ${kind} id "${id}" is not URL-safe. Use only letters, numbers and hyphens (e.g. "my-new-project").`);
  }
  const key = `${kind}:${String(id).toLowerCase()}`;
  if (seen.has(key)) throw new Error(`[build] duplicate ${kind} id "${id}". Ids must be unique.`);
  seen.add(key);
}

/* Social networks can't read .avif. Use the page's own image only when it is
   a format they understand and the file exists. */
const unsupportedShareImages = new Set();
const SHARE_FORMATS = ['jpg', 'jpeg', 'png', 'webp'];
/* .avif images are converted to .jpg copies in assets/share/ at build time
   (needs the optional "sharp" package; see prepareShareImages). */
const shareMap = new Map();
const cleanRel = (r) => String(r || '').replace(/^\/+/, '');

function ogImageFor(rawRel) {
  const rel = cleanRel(rawRel);
  if (!rel) return DEFAULT_OG_IMAGE;
  if (shareMap.has(rel)) return shareMap.get(rel);
  if (!/\.(jpe?g|png|webp|gif)$/i.test(rel)) {
    /* e.g. photo.avif: look for photo.jpg / .png / .webp beside it. */
    const base = String(rel).replace(/\.[^./]+$/, '');
    const sibling = SHARE_FORMATS.map(ext => `${base}.${ext}`).find(fileExists);
    if (sibling) return sibling;
    unsupportedShareImages.add(rel);
    return DEFAULT_OG_IMAGE;
  }
  if (!fileExists(rel)) { warn(`image file not found: ${rel} (the default share image is used instead).`); return DEFAULT_OG_IMAGE; }
  return rel;
}

function emit(relPath, content) {
  const full = path.join(REPO, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  written.push(relPath);
}

/* Fixed month names ("Sept" is intentional, same as the site's cards). */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
function fmtDate(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || '');
  if (!m) return '';
  const mi = parseInt(m[2], 10);
  if (mi < 1 || mi > 12) return '';
  return `${parseInt(m[3], 10)} ${MONTHS[mi - 1]} ${m[1]}`;
}

const malawiToday = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);

/* --------------------------------------------------------------- page shell */

const LOGOS_SECTION = `
  <section class="section" style="padding-block:3rem;">
    <div class="container">
      <h3 class="center" style="margin-bottom:2rem;">Trusted by the Best</h3>
      <div data-logos></div>
    </div>
  </section>`;

/* One full HTML document. `main` is the markup inside <main>; `script` is the
   body of the page's module script (the page imports are added by the caller). */
function shell({ root, title, description, urlPath, ogType = 'website', ogImage, ogImageAlt = '',
  jsonLd = [], noindex = false, extraHead = '', bodyClass = '', main, script }) {
  const canonical = absUrl(urlPath);
  const ogRel = ogImageFor(ogImage);
  return `<!DOCTYPE html>
<html lang="en" data-root="${root}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${canonical}">
${noindex ? '<meta name="robots" content="noindex, follow">\n' : ''}<meta property="og:site_name" content="${SITE_NAME}">
<meta property="og:type" content="${ogType}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${absAsset(ogRel)}">
${ogImageAlt ? `<meta property="og:image:alt" content="${esc(ogImageAlt)}">\n` : ''}<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${absAsset(ogRel)}">
<link rel="stylesheet" href="${root}css/style.css">
<link rel="icon" type="image/png" href="${root}assets/logos/favicon.png">
<script src="https://cdn.jsdelivr.net/npm/animejs@3.2.1/lib/anime.min.js"></script>
${jsonLd.map(o => `<script type="application/ld+json">\n${ldJson(o)}\n</script>`).join('\n')}
${extraHead}
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
<div id="header-slot"></div>
<main id="main">
${main}
</main>
<div id="footer-slot"></div>
<script type="module">
${script}
</script>
</body>
</html>
`;
}

const breadcrumbLd = (crumbs) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: crumbs.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: url }))
});

const publisherLd = { '@type': 'Organization', name: SITE_NAME, url: SITE_URL + '/' };

/* ------------------------------------------------- load the browser renderers */

/* js/case-studies.js and js/articles.js are browser modules that read
   document.documentElement.dataset.root when they load. Give them a stand-in
   `document` and import a temporary .mjs copy (works whatever "type" your
   package.json declares). Generated pages sit two folders deep, so root is ../../ */
const tmpDirs = [];
async function loadBrowserModule(relPath, root) {
  const src = fs.readFileSync(path.join(REPO, relPath), 'utf8');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'equip-build-'));
  tmpDirs.push(dir);
  const file = path.join(dir, path.basename(relPath).replace(/\.js$/, '.mjs'));
  fs.writeFileSync(file, src);
  globalThis.document = { documentElement: { dataset: { root } }, addEventListener() {} };
  globalThis.window = { location: { pathname: '/', search: '', href: 'http://localhost/' } };
  return import(pathToFileURL(file).href);
}

/* ------------------------------------------------------------- case studies */

async function buildCaseStudies() {
  const mod = await loadBrowserModule('js/case-studies.js', '../../');
  const raw = readJson('data/case-studies.json').caseStudies || [];
  const all = raw
    .map(cs => ({ metrics: [], ...cs }))
    .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
  const seen = new Set();
  const root = '../../';

  for (const cs of all) {
    checkId('case study', cs.id, seen);
    const urlPath = `case-studies/${cs.id}/`;
    const service = SERVICES[cs.serviceSlug];
    if (!service) warn(`case study "${cs.id}": unknown serviceSlug "${cs.serviceSlug}".`);
    const description = clip(plain(cs.description) || plain(cs.challenge) || `${cs.title} — ${cs.client}, ${cs.period}.`);
    if (!plain(cs.description)) warn(`case study "${cs.id}": no "description" field, so the page falls back to the challenge text for its meta description.`);

    const related = mod.relatedCaseStudies(all, cs);
    const detail = mod.renderCaseStudyDetail(cs, related);
    const title = `${plain(cs.title)} — ${SITE_NAME}`;
    const ogRel = ogImageFor(cs.heroImage);

    const crumbs = [['Home', SITE_URL + '/'], ['Our Work', absUrl('work')]];
    if (service) crumbs.push([service.name, absUrl(service.page)]);
    crumbs.push([plain(cs.title), absUrl(urlPath)]);

    const jsonLd = [
      {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: plain(cs.title),
        description,
        image: [absAsset(ogRel)],
        datePublished: cs.publishedAt,
        dateModified: cs.publishedAt,
        author: publisherLd,
        publisher: publisherLd,
        mainEntityOfPage: absUrl(urlPath),
        keywords: (cs.tags || []).join(', ')
      },
      breadcrumbLd(crumbs)
    ];

    const main = `
  <div id="caseStudyContent">${detail}</div>

  <section style="padding-block:4rem; border-top:1px solid rgba(246,244,238,.12); background-image: url('${root}assets/images/discover.webp'); background-size: cover; background-position: center;">
    <div class="container" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:1.5rem;">
      <h3 class="mt-0" style="max-width:26ch; color:var(--gold);">Explore more case studies</h3>
      <a href="${root}work${service ? '?service=' + cs.serviceSlug : ''}" class="btn btn-gold">View all projects</a>
    </div>
  </section>
${LOGOS_SECTION}`;

    const script = `  import '${root}js/main.js';
  import '${root}js/carousel.js';
  import { loadCaseStudies, relatedCaseStudies, wireCaseStudyPagination } from '${root}js/case-studies.js';
  import { initHeroAnimations } from '${root}js/hero-animations.js';
  import { initLogoMarquee } from '${root}js/detail-page.js';

  initHeroAnimations();
  initLogoMarquee();
  /* The first page of "More Projects" is already in the HTML; this wires the
     previous/next pagination. */
  try {
    const all = await loadCaseStudies('', { featuredOnly: false });
    const study = all.find(cs => cs.id === ${JSON.stringify(cs.id)});
    if (study) wireCaseStudyPagination(document.getElementById('caseStudyContent'), relatedCaseStudies(all, study));
  } catch (err) {
    console.warn('[case-study] could not load related projects', err);
  }`;

    emit(`${urlPath}index.html`, shell({
      root, title, description, urlPath, ogType: 'article', ogImage: cs.heroImage,
      ogImageAlt: cs.heroImageAlt, jsonLd, main, script
    }));
    sitemap.push({ loc: absUrl(urlPath), lastmod: cs.publishedAt });
  }
  return all.length;
}

/* ----------------------------------------------------------------- articles */

async function buildArticles() {
  const mod = await loadBrowserModule('js/articles.js', '../../');
  const articles = readJson('data/articles.json').articles || [];
  const published = articles.filter(a => a && a.draft !== true);
  const seen = new Set();
  const root = '../../';

  for (const article of articles) {
    checkId('article', article.id, seen);
    const urlPath = `articles/${article.id}/`;
    const isDraft = article.draft === true;
    const description = clip(plain(article.excerpt) || plain(article.title));
    const title = `${plain(article.title)} — ${SITE_NAME}`;
    const ogSrc = (article.mainImage && article.mainImage.src) || article.image || '';
    const ogRel = ogImageFor(ogSrc);
    const detail = mod.renderArticleDetail(article, published);

    const author = article.author && article.author.trim()
      ? { '@type': 'Person', name: article.author.trim() }
      : publisherLd;
    const jsonLd = [
      {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: plain(article.title),
        description,
        image: [absAsset(ogRel)],
        datePublished: article.date,
        dateModified: article.date,
        author,
        publisher: publisherLd,
        mainEntityOfPage: absUrl(urlPath),
        keywords: (article.tags || []).join(', ')
      },
      breadcrumbLd([['Home', SITE_URL + '/'], ['Updates', absUrl('updates/')], [plain(article.title), absUrl(urlPath)]])
    ];

    const main = `
  <div id="articleContent">${detail}</div>

  <section style="padding-block:4rem; border-top:1px solid rgba(246,244,238,.12); background-image: url('${root}assets/images/discover.webp'); background-size: cover; background-position: center;">
    <div class="container" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:1.5rem;">
      <h3 class="mt-0" style="max-width:26ch; color:var(--gold);">Explore more updates</h3>
      <a href="${root}updates/" class="btn btn-gold">View all updates</a>
    </div>
  </section>
${LOGOS_SECTION}`;

    const script = `  import '${root}js/main.js';
  import '${root}js/carousel.js';
  import { wireSharePopup } from '${root}js/articles.js';
  import { initHeroAnimations } from '${root}js/hero-animations.js';
  import { initLogoMarquee } from '${root}js/detail-page.js';

  wireSharePopup(document.getElementById('articleContent'));
  initHeroAnimations();
  initLogoMarquee();`;

    /* Drafts stay reachable by direct link (as before) but are kept out of
       search results and the sitemap. */
    emit(`${urlPath}index.html`, shell({
      root, title, description, urlPath, ogType: 'article', ogImage: ogSrc,
      ogImageAlt: article.mainImage && article.mainImage.alt, jsonLd, noindex: isDraft, main, script
    }));
    if (!isDraft) sitemap.push({ loc: absUrl(urlPath), lastmod: article.date });
  }
  return articles.length;
}

/* ------------------------------------------- updates: podcasts, webinars, jobs */

const PLATFORM_LABELS = {
  youtube: 'YouTube', spotify: 'Spotify', applepodcasts: 'Apple Podcasts', apple: 'Apple Podcasts',
  zoom: 'Recording', form: 'Registration form'
};
const ICONS = {
  youtube: '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><path d="M21.6 7.2a2.8 2.8 0 0 0-2-2C17.9 4.8 12 4.8 12 4.8s-5.9 0-7.6.4a2.8 2.8 0 0 0-2 2A29 29 0 0 0 2 12a29 29 0 0 0 .4 4.8 2.8 2.8 0 0 0 2 2c1.7.4 7.6.4 7.6.4s5.9 0 7.6-.4a2.8 2.8 0 0 0 2-2A29 29 0 0 0 22 12a29 29 0 0 0-.4-4.8zM10 15.2V8.8L15.5 12 10 15.2z"/></svg>',
  spotify: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke-width="2"/><path d="M8 10.5c2.7-.8 5.3-.5 7.5.8M8.3 13.2c2.2-.6 4.2-.3 6 .8M8.6 15.7c1.7-.5 3.2-.2 4.6.7" stroke-width="1.6" stroke-linecap="round"/></svg>',
  apple: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/><path d="M7.5 16.5a6.4 6.4 0 0 1 0-9M16.5 7.5a6.4 6.4 0 0 1 0 9M4.8 19.2a10.2 10.2 0 0 1 0-14.4M19.2 4.8a10.2 10.2 0 0 1 0 14.4" stroke-width="1.8" stroke-linecap="round"/></svg>',
  globe: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke-width="1.8"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3z" stroke-width="1.6"/></svg>',
  mail: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" stroke-width="1.8"/><path d="M3.5 7l8.5 6 8.5-6" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
};
function iconFor(key, url) {
  const k = String(key || '').toLowerCase();
  if (k.includes('youtube')) return ICONS.youtube;
  if (k.includes('spotify')) return ICONS.spotify;
  if (k.includes('apple')) return ICONS.apple;
  if (k.includes('mail') || String(url).toLowerCase().startsWith('mailto:')) return ICONS.mail;
  return ICONS.globe;
}

/* Links still containing the REPLACE placeholder are left out of the static
   pages, so nothing points at a dead address. */
const usableLinks = (links) => Object.entries(links || {}).filter(([, u]) => u && !/REPLACE/i.test(u));
const isFormLink = (key, url) =>
  /^(form|register|registration|rsvp|signup)$/i.test(String(key || '')) ||
  /docs\.google\.com\/forms|forms\.gle|eventbrite\./i.test(String(url || ''));
const isExternal = (u) => /^https?:\/\//i.test(u || '');

function linkBtn(key, url, verb, label) {
  const text = label || PLATFORM_LABELS[String(key).toLowerCase()] || key;
  const aria = verb ? `${verb} on ${text}` : text;
  return `<a class="pc-platform-btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(aria)}">${iconFor(key, url)}<span>${esc(text)}</span></a>`;
}
const linkGroup = (entries, verb) =>
  entries.length ? `<div class="pcm-links">${entries.map(([k, u]) => linkBtn(k, u, verb)).join('')}</div>` : '';

const proseP = (text) => `<p style="color:var(--ink-soft); line-height:1.7; margin:0 0 1em;">${esc(text)}</p>`;

const UPDATES_HEAD_CSS = `<style>
  .ep-list{list-style:none;margin:0;padding:0}
  .ep-item{padding:1.1rem 0;border-bottom:1px solid var(--line)}
  .ep-item:last-child{border-bottom:0}
  .ep-item h3{font-size:1.1rem;line-height:1.25;margin:0 0 .35rem}
  .ep-item p{font-size:.95rem;line-height:1.55;margin:0 0 .75rem;color:var(--ink-soft)}
  .ev-figure{max-width:460px;margin:0 auto 1.75rem}
  .ev-figure img{display:block;width:100%;height:auto}
  .ev-embed{position:relative;aspect-ratio:16/9;margin:0 0 1.5rem}
  .ev-embed iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
</style>`;

/* The split "window" shared by every updates detail page: image on the left,
   details on the right (same look as the Data Division item pages). */
function updatesPageBody({ root, kicker, title, backHash, byline, imageHtml, sectionsHtml }) {
  return `
  <section class="dd-wrap">
      <p class="dd-page__back"><a href="${root}updates/#${backHash}">← Back to updates</a></p>
      <div class="dd-page">
        <div class="dd-modal__visual">${imageHtml}</div>
        <div class="dd-modal__details">
          <span class="dd-modal__details-tag">${esc(kicker)}</span>
          <hr class="dd-modal__details-rule">
          <h1 class="dd-modal__details-title">${esc(title)}</h1>
          ${byline ? `<p class="article-byline">${esc(byline)}</p>` : ''}
          ${sectionsHtml}
        </div>
      </div>
  </section>
${LOGOS_SECTION}`;
}

const UPDATES_SCRIPT = (root, withToggles) => `  import '${root}js/main.js';
  import '${root}js/split-page.js';
  import { initLogoMarquee${withToggles ? ', initStatusToggles' : ''} } from '${root}js/detail-page.js';

  initLogoMarquee();${withToggles ? '\n  initStatusToggles();' : ''}`;

const formatPeople = (p) => !p || !p.length ? '' : p.length === 1 ? p[0] : p.length === 2 ? p.join(' & ') : p.slice(0, -1).join(', ') + ' & ' + p[p.length - 1];

/* "10:00 AM CAT" on 2026-08-28 -> 2026-08-28T10:00:00+02:00 (CAT is UTC+2). */
function eventStart(date, time) {
  const t = /(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(time || '');
  if (!t) return date;
  let h = parseInt(t[1], 10) % 12;
  if (/pm/i.test(t[3])) h += 12;
  return `${date}T${String(h).padStart(2, '0')}:${t[2]}:00+02:00`;
}

function buildPodcastPage(series, episodes, seen) {
  checkId('podcast', series.id, seen);
  const root = '../../../';
  const urlPath = `updates/podcasts/${series.id}/`;
  const latest = episodes[0];
  const coverRel = fileExists(series.coverArt) ? series.coverArt : latest.image;
  const people = formatPeople(series.people);
  const description = clip(plain(series.description) || plain(series.title));
  const showLinks = usableLinks(series.links);
  const meta = [people && `By ${people}`, `${episodes.length} episode${episodes.length !== 1 ? 's' : ''}`, `Latest: ${fmtDate(latest.date)}`].filter(Boolean).join(' · ');

  const episodesHtml = episodes.map(ep => `
          <li class="ep-item">
            <div class="pcm-ep-meta">${ep.episodeNumber ? `<span class="pcm-ep-num">Episode ${esc(ep.episodeNumber)}</span>` : ''}<span class="pcm-ep-date">${esc(fmtDate(ep.date))}</span></div>
            <h3>${esc(ep.title)}</h3>
            ${ep.excerpt ? `<p>${esc(ep.excerpt)}</p>` : ''}
            ${linkGroup(usableLinks(ep.links), 'Listen')}
          </li>`).join('');

  const main = updatesPageBody({
    root, kicker: 'Podcast', title: series.title, backHash: 'podcasts', byline: meta,
    imageHtml: `<img src="${root}${esc(String(coverRel).replace(/^\//, ''))}" alt="${esc(series.title)}" onerror=\"this.style.display='none'\">`,
    sectionsHtml: `
        <div class="case-study-section"><h2>About the show</h2><div class="prose">${proseP(series.description)}</div></div>
        ${showLinks.length ? `<div class="case-study-section"><h2>Listen to the show</h2>${linkGroup(showLinks, 'Listen')}</div>` : ''}
        <div class="case-study-section"><h2>All episodes</h2><ul class="ep-list">${episodesHtml}
        </ul></div>`
  });

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'PodcastSeries',
      name: series.title,
      description,
      url: absUrl(urlPath),
      image: absAsset(ogImageFor(coverRel)),
      publisher: publisherLd,
      sameAs: showLinks.map(([, u]) => u),
      episode: episodes.map(ep => ({
        '@type': 'PodcastEpisode',
        name: ep.title,
        description: plain(ep.excerpt),
        datePublished: ep.date,
        episodeNumber: ep.episodeNumber
      }))
    },
    breadcrumbLd([['Home', SITE_URL + '/'], ['Updates', absUrl('updates/')], [series.title, absUrl(urlPath)]])
  ];

  emit(`${urlPath}index.html`, shell({
    root, title: `${plain(series.title)} — ${SITE_NAME}`, description, urlPath, ogType: 'website',
    ogImage: coverRel, ogImageAlt: series.title, jsonLd, extraHead: UPDATES_HEAD_CSS + SPLIT_PAGE_CSS, bodyClass: 'page-split', main, script: UPDATES_SCRIPT(root, false)
  }));
  sitemap.push({ loc: absUrl(urlPath), lastmod: latest.date });
}

function buildWebinarPage(item, seen) {
  checkId('webinar', item.id, seen);
  const root = '../../../';
  const urlPath = `updates/webinars/${item.id}/`;
  const description = clip(plain(item.excerpt) || plain(item.title));
  const entries = usableLinks(item.links);
  const formLinks = entries.filter(([k, u]) => isFormLink(k, u));
  const watchLinks = entries.filter(([k, u]) => !isFormLink(k, u));
  const upcomingAtBuild = String(item.date).slice(0, 10) >= malawiToday();
  const when = (state) => (state === (upcomingAtBuild ? 'upcoming' : 'past') ? '' : ' hidden');
  const timeBit = item.time ? ` • ${item.time}` : '';

  const upcomingBlock = `
        <div data-when="upcoming"${when('upcoming')}>
          <div class="case-study-section"><h2>Register for this webinar</h2>
            <p class="article-byline" style="margin-bottom:1rem;">Live: ${esc(fmtDate(item.date))}${esc(timeBit)}</p>
            ${formLinks.length ? linkGroup(formLinks.map(([k, u]) => [k, u]), '') : '<p style="color:var(--ink-soft);">Registration details coming soon.</p>'}
          </div>
        </div>`;
  const pastBlock = `
        <div data-when="past"${when('past')}>
          <div class="case-study-section"><h2>Watch the recording</h2>
            ${item.embedUrl ? `<div class="ev-embed"><iframe src="${esc(item.embedUrl)}" title="${esc(item.title)}" loading="lazy" allowfullscreen></iframe></div>` : ''}
            ${watchLinks.length ? linkGroup(watchLinks, 'Watch') : '<p style="color:var(--ink-soft);">The recording will be available here soon.</p>'}
          </div>
        </div>`;

  const main = updatesPageBody({
    root, kicker: 'Webinar', title: item.title, backHash: 'webinars',
    byline: `${fmtDate(item.date)}${item.time ? ' · ' + item.time : ''}`,
    imageHtml: `<img src="${root}${esc(String(item.image).replace(/^\//, ''))}" alt="${esc(item.title)}" onerror=\"this.style.display='none'\">`,
    sectionsHtml: `
        <div class="case-study-section"><h2>About this webinar</h2><div class="prose">${proseP(item.excerpt)}</div></div>
        <div data-event-date="${esc(String(item.date).slice(0, 10))}">${upcomingBlock}${pastBlock}
        </div>`
  });

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Event',
      name: item.title,
      description: plain(item.excerpt),
      startDate: eventStart(item.date, item.time),
      eventStatus: 'https://schema.org/EventScheduled',
      eventAttendanceMode: 'https://schema.org/OnlineEventAttendanceMode',
      location: { '@type': 'VirtualLocation', url: absUrl(urlPath) },
      image: [absAsset(ogImageFor(item.image))],
      organizer: publisherLd
    },
    breadcrumbLd([['Home', SITE_URL + '/'], ['Updates', absUrl('updates/')], [item.title, absUrl(urlPath)]])
  ];

  emit(`${urlPath}index.html`, shell({
    root, title: `${plain(item.title)} — ${SITE_NAME}`, description, urlPath, ogType: 'website',
    ogImage: item.image, ogImageAlt: item.title, jsonLd, extraHead: UPDATES_HEAD_CSS + SPLIT_PAGE_CSS, bodyClass: 'page-split', main, script: UPDATES_SCRIPT(root, true)
  }));
  sitemap.push({ loc: absUrl(urlPath), lastmod: String(item.date).slice(0, 10) });
}

function buildOpportunityPage(item, seen) {
  checkId('opportunity', item.id, seen);
  const root = '../../../';
  const urlPath = `updates/opportunities/${item.id}/`;
  const description = clip(plain(item.excerpt) || plain(item.title));
  const closedAtBuild = !!item.deadline && item.deadline < malawiToday();
  const when = (state) => (state === (closedAtBuild ? 'closed' : 'open') ? '' : ' hidden');
  const link = String(item.link || 'contact').replace(/(^|\/)index\.html(?=$|[?#])/, '$1').replace(/\.html(?=$|[?#])/, '');
  const applyHref = isExternal(link) ? link : root + String(link).replace(/^\//, '');
  const applyLabel = isExternal(link) ? 'Application form' : 'Contact us';

  const openBlock = `
        <div data-when="open"${when('open')}>
          <div class="case-study-section"><h2>Apply for this opportunity</h2>
            ${item.deadline ? `<p class="article-byline" style="margin-bottom:1rem;">Apply by ${esc(fmtDate(item.deadline))}</p>` : ''}
            <div class="pcm-links">${linkBtn('link', applyHref, 'Apply', applyLabel)}</div>
          </div>
        </div>`;
  const closedBlock = `
        <div data-when="closed"${when('closed')}>
          <div class="case-study-section"><h2>Applications closed</h2>
            <p style="color:var(--ink-soft);">This opportunity closed on ${esc(fmtDate(item.deadline))}.</p>
          </div>
        </div>`;

  const main = updatesPageBody({
    root, kicker: 'Opportunity', title: item.title, backHash: 'opportunities',
    byline: item.deadline ? `Deadline: ${fmtDate(item.deadline)}` : fmtDate(item.date),
    imageHtml: `<img src="${root}${esc(String(item.image).replace(/^\//, ''))}" alt="${esc(item.title)}" onerror=\"this.style.display='none'\">`,
    sectionsHtml: `
        <div class="case-study-section"><h2>About this opportunity</h2><div class="prose">${proseP(item.excerpt)}</div></div>
        <div${item.deadline ? ` data-deadline="${esc(item.deadline)}"` : ''}>${item.deadline ? openBlock + closedBlock : openBlock.replace(' hidden', '')}
        </div>`
  });

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: item.title,
      description: plain(item.excerpt),
      url: absUrl(urlPath),
      datePublished: item.date,
      image: absAsset(ogImageFor(item.image)),
      publisher: publisherLd
    },
    breadcrumbLd([['Home', SITE_URL + '/'], ['Updates', absUrl('updates/')], [item.title, absUrl(urlPath)]])
  ];

  emit(`${urlPath}index.html`, shell({
    root, title: `${plain(item.title)} — ${SITE_NAME}`, description, urlPath, ogType: 'website',
    ogImage: item.image, ogImageAlt: item.title, jsonLd, extraHead: UPDATES_HEAD_CSS + SPLIT_PAGE_CSS, bodyClass: 'page-split', main, script: UPDATES_SCRIPT(root, true)
  }));
  sitemap.push({ loc: absUrl(urlPath), lastmod: String(item.date).slice(0, 10) });
}

function buildUpdates() {
  const data = readJson('data/updates.json');
  const items = Array.isArray(data.items) ? data.items : [];
  const seriesList = Array.isArray(data.podcastSeries) ? data.podcastSeries : [];
  const counts = { podcasts: 0, webinars: 0, opportunities: 0 };

  const episodesBySeries = {};
  for (const it of items) {
    if (it && it.type === 'podcast') (episodesBySeries[it.seriesId] = episodesBySeries[it.seriesId] || []).push(it);
  }
  const seenPodcasts = new Set();
  for (const series of seriesList) {
    const eps = (episodesBySeries[series.id] || []).slice().sort((a, b) =>
      String(b.date || '').localeCompare(String(a.date || '')) || (b.episodeNumber || 0) - (a.episodeNumber || 0));
    if (!eps.length) { warn(`podcast series "${series.id}" has no episodes, so no page was generated (same as the Updates page).`); continue; }
    buildPodcastPage(series, eps, seenPodcasts);
    counts.podcasts++;
  }
  const seenWebinars = new Set();
  const seenOpps = new Set();
  for (const it of items) {
    if (!it) continue;
    if (it.type === 'webinar') { buildWebinarPage(it, seenWebinars); counts.webinars++; }
    else if (it.type === 'opportunity') { buildOpportunityPage(it, seenOpps); counts.opportunities++; }
  }
  return counts;
}


/* ------------------------------------------------- data division portal items */

const SPLIT_PAGE_CSS = `<style>
  /* Same split "window" as the portal pop-up, but as a full page:
     visual on the left, details on the right, both using the pop-up's own
     classes. Stacks on phones. */
  .dd-wrap{width:min(1600px,94vw); margin-inline:auto; padding:clamp(5.5rem,9vw,7rem) 0 clamp(2rem,4vw,3rem);}
  .dd-page__back{margin:0 0 1rem; font-size:.95rem;}
  .dd-page{display:flex; flex-direction:column; background:var(--paper); border-radius:8px; overflow:hidden; box-shadow:0 20px 50px rgba(10,21,38,.18);}
  .dd-page .dd-modal__visual{flex:0 0 auto; width:100%; height:auto; max-height:none; min-height:0;}
  .dd-page .dd-modal__visual .dd-modal__chart-wrap{height:clamp(300px,55vw,420px); flex:none;}
  .dd-page .dd-modal__visual img{display:block; max-width:100%; max-height:70vh; height:auto; margin:0 auto;}
  .dd-page .dd-modal__visual iframe{height:clamp(420px,70vh,600px);}
  .dd-page .dd-modal__details{flex:0 0 auto; width:100%; overflow:visible; padding:clamp(1.5rem,5vw,2rem);}
  /* Header on these pages: navy links + navy logo (no hero behind it). */
  .brand-logo-dark{display:none;}
  body.page-split .site-header{transition:transform .3s var(--ease), background .2s var(--ease);}
  body.page-split .brand-logo-light{display:none;}
  body.page-split .brand-logo-dark{display:block; height:32px; width:auto;}
  body.page-split .main-nav a, body.page-split .dropdown-toggle, body.page-split .nav-toggle{color:var(--navy);}
  body.page-split .main-nav a[aria-current="page"]{color:var(--gold);}
  body.page-split.nav-open .brand-logo-light, body.page-split.services-menu-open .brand-logo-light{display:block;}
  body.page-split.nav-open .brand-logo-dark, body.page-split.services-menu-open .brand-logo-dark{display:none;}
  body.page-split.nav-open .nav-toggle, body.page-split.services-menu-open .main-nav a,
  body.page-split.services-menu-open .dropdown-toggle{color:var(--cream);}
  .dd-page .dd-modal__details .case-study-section{margin:0 0 clamp(1.25rem,2.5vw,1.75rem);}
  .dd-page .dd-modal__details .case-study-section h2{font-size:1.1rem; letter-spacing:.02em; margin:0 0 .6rem;}
  .dd-page .dd-modal__details .prose p{font-size:1rem; line-height:1.6; margin:0 0 .8rem;}
  .dd-page .dd-modal__details .article-byline{margin:0 0 .75rem; font-size:.9rem; color:var(--ink-soft);}
  .dd-page .ev-embed{margin:0 0 1rem;}
  .dd-page__meta{display:flex; flex-wrap:wrap; align-items:center; gap:.5rem .75rem; margin:0 0 1rem;}
  .dd-page__badge{font-size:.72rem; font-weight:600; letter-spacing:.06em; text-transform:uppercase; color:var(--cream); background:var(--navy); padding:.25rem .6rem; border-radius:3px;}
  .dd-page__updated{font-size:.8rem; color:var(--ink-soft);}
  @media (min-width:700px){
    .dd-wrap{padding-top:6.5rem;}
    .dd-page{flex-direction:row; height:calc(100dvh - 11rem); min-height:560px; max-height:960px;}
    .dd-page .dd-modal__visual{flex:0 0 50%; width:50%; height:auto; overflow:hidden;}
    .dd-page .dd-modal__visual .dd-modal__chart-wrap{flex:1 1 auto; height:auto; min-height:0;}
    .dd-page .dd-modal__visual img{max-height:100%; object-fit:contain; margin:auto;}
    .dd-page .dd-modal__visual iframe{flex:1 1 auto; height:100%; min-height:0;}
    .dd-page .dd-modal__details{flex:0 0 50%; width:50%; overflow-y:auto; padding:clamp(2.5rem,4vw,3.5rem);}
  }
</style>`;

const DD_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function ddUpdated(ym) {
  const m = /^(\d{4})-(\d{2})/.exec(ym || '');
  if (!m || +m[2] < 1 || +m[2] > 12) return '';
  return `Updated: ${DD_MONTHS[+m[2] - 1]}, ${m[1]}`;
}

async function buildPortal() {
  const root = '../../';
  const mod = await loadBrowserModule('js/data-division.js', root);
  const { validateChartItem, modalDetailsHtml, ddTypeName } = globalThis.window.__ddCharts;
  const items = (readJson('data/data-division.json').items || []).filter(Boolean);
  const seen = new Set();

  for (const item of items) {
    checkId('portal item', item.id, seen);
    const urlPath = `portal/${item.id}/`;
    const title = plain(item.title);
    const description = clip(plain(item.description) || `${title}: ${item.type} from the ${SITE_NAME} Data Division.`);
    const ogSrc = item.type === 'image' ? item.image : '';
    const lastmod = /^\d{4}-\d{2}$/.test(item.updated || '') ? item.updated + '-01' : undefined;

    let visual = '';
    let scriptExtra = '';
    if (item.type === 'chart' && validateChartItem(item).ok) {
      visual = `<div class="dd-modal__chart-wrap"><canvas id="ddPageChart" role="img" aria-label="${esc(ddTypeName(item))}: ${esc(title)}"></canvas></div>`;
      scriptExtra = 'chart';
    } else if (item.type === 'image' && item.image) {
      if (!fileExists(item.image)) warn(`portal item "${item.id}": image file not found: ${item.image}`);
      visual = `<img src="${root}${esc(String(item.image).replace(/^\//, ''))}" alt="${esc(title)}">`;
    } else if (item.type === 'dashboard' && /^https?:\/\//i.test(item.embedUrl || '') && !/REPLACE_WITH/i.test(item.embedUrl)) {
      visual = `<iframe src="${esc(item.embedUrl)}" title="${esc(title)} — embedded dashboard" loading="lazy"></iframe>`;
    } else if (item.type === 'article') {
      visual = `<h3>${esc(title)}</h3>`;
    } else {
      visual = `<div class="dd-fallback">${item.type === 'dashboard' ? 'Dashboard' : 'Visual'} coming soon</div>`;
    }

    const visualClass = 'dd-modal__visual' + ({ chart: ' dd-modal__visual--chart', article: ' dd-modal__visual--article' }[item.type] || '')
      + (visual.startsWith('<div class="dd-fallback">') ? ' dd-modal__visual--fallback' : '');
    const modeLabel = { interactive: 'Interactive', static: 'Static' }[String(item.mode || '').toLowerCase()] || '';
    const upd = ddUpdated(item.updated);
    const main = `
  <section class="dd-wrap">
      <p class="dd-page__back"><a href="${root}services/data-division">← Back to the Data Division portal</a></p>
      <div class="dd-page">
        <div class="${visualClass}">${visual}</div>
        <div class="dd-modal__details">
          ${modeLabel || upd ? `<p class="dd-page__meta">${modeLabel ? `<span class="dd-page__badge">${modeLabel}</span>` : ''}${upd ? `<span class="dd-page__updated">${esc(upd)}</span>` : ''}</p>` : ''}
          ${modalDetailsHtml(item).replace('<h2 class="dd-modal__details-title"', '<h1 class="dd-modal__details-title"').replace('</h2>', '</h1>')}
        </div>
      </div>
  </section>
${LOGOS_SECTION}`;

    const pageLd = {
      '@context': 'https://schema.org',
      '@type': item.type === 'article' ? 'Article' : 'WebPage',
      name: title,
      headline: title,
      description,
      url: absUrl(urlPath),
      ...(ogSrc && ogImageFor(ogSrc) !== DEFAULT_OG_IMAGE ? { image: absAsset(ogImageFor(ogSrc)) } : {}),
      ...(item.sector ? { about: item.sector } : {}),
      ...(lastmod ? { dateModified: lastmod } : {}),
      ...(item.source ? { isBasedOn: item.sourceUrl ? { '@type': 'CreativeWork', name: item.source, url: item.sourceUrl } : item.source } : {}),
      publisher: publisherLd
    };
    const jsonLd = [
      pageLd,
      breadcrumbLd([['Home', SITE_URL + '/'], ['Data Division', absUrl('services/data-division')], [title, absUrl(urlPath)]])
    ];

    const chartScript = scriptExtra === 'chart' ? `
  const item = ${ldJson(item)};
  const cdn = document.createElement('script');
  cdn.src = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js';
  cdn.onload = () => {
    const dd = document.createElement('script');
    dd.src = '${root}js/data-division.js';
    dd.onload = async () => {
      try { window.Chart.defaults.font.family = "'Libre Franklin', -apple-system, sans-serif"; } catch (e) {}
      try { await Promise.race([document.fonts.load('400 12px "Libre Franklin"'), new Promise(r => setTimeout(r, 2500))]); } catch (e) {}
      const cfg = window.__ddCharts.buildChartConfig(item, 'modal');
      if (cfg) new window.Chart(document.getElementById('ddPageChart'), cfg);
    };
    document.head.appendChild(dd);
  };
  document.head.appendChild(cdn);` : '';

    const script = `  import '${root}js/main.js';
  import '${root}js/split-page.js';
  import { initLogoMarquee } from '${root}js/detail-page.js';
  initLogoMarquee();${chartScript}`;

    emit(`${urlPath}index.html`, shell({
      root, title: `${title} — Data Division | ${SITE_NAME}`, description, urlPath, ogImage: ogSrc,
      ogImageAlt: ogSrc ? title : '', jsonLd, extraHead: SPLIT_PAGE_CSS, bodyClass: 'page-split', main, script
    }));
    sitemap.push({ loc: absUrl(urlPath), lastmod });
  }
  return items.length;
}

/* ------------------------------------------------------------------ sitemap */

function writeSitemap() {
  const entries = [
    ...STATIC_PAGES.map(p => ({ loc: SITE_URL + p })),
    ...sitemap
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map(e => `  <url>\n    <loc>${esc(e.loc)}</loc>${e.lastmod ? `\n    <lastmod>${esc(String(e.lastmod).slice(0, 10))}</lastmod>` : ''}\n  </url>`).join('\n')}
</urlset>
`;
  emit('sitemap.xml', xml);
  return entries.length;
}

/* --------------------------------------------------------------------- main */

/* Link previews (LinkedIn, Facebook, WhatsApp) can't show .avif. If "sharp" is
   installed, every .avif named anywhere in data/*.json gets a 1200px .jpg copy
   in assets/share/ (regenerated on each build, never committed) and pages use
   that copy as their share image. A .jpg/.png/.webp already sitting next to
   the .avif wins, so nothing is converted needlessly. */
async function prepareShareImages() {
  let sharp;
  try { sharp = (await import('sharp')).default; } catch { return { converted: 0, available: false }; }
  const found = new Set();
  const walk = (v) => {
    if (typeof v === 'string') { if (/\.avif$/i.test(v)) found.add(cleanRel(v)); }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  const dataDir = path.join(REPO, 'data');
  for (const f of fs.existsSync(dataDir) ? fs.readdirSync(dataDir) : []) {
    if (!f.endsWith('.json')) continue;
    try { walk(JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8'))); } catch { /* bad JSON is reported elsewhere */ }
  }
  let converted = 0;
  for (const rel of found) {
    const base = rel.replace(/\.[^./]+$/, '');
    if (SHARE_FORMATS.some(ext => fileExists(`${base}.${ext}`))) continue;
    if (!fileExists(rel)) continue;
    const name = rel.replace(/^assets\/(images\/)?/, '').replace(/\.avif$/i, '')
      .toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    const out = `assets/share/${name}.jpg`;
    try {
      fs.mkdirSync(path.join(REPO, 'assets/share'), { recursive: true });
      await sharp(path.join(REPO, rel))
        .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 82, mozjpeg: true })
        .toFile(path.join(REPO, out));
      shareMap.set(rel, out);
      converted++;
    } catch (err) {
      warn(`could not make a share image from ${rel}: ${err.message}`);
    }
  }
  return { converted, available: true };
}

async function main() {
  const started = Date.now();
  for (const dir of GENERATED_DIRS) fs.rmSync(path.join(REPO, dir), { recursive: true, force: true });

  const share = await prepareShareImages();
  const caseStudies = await buildCaseStudies();
  const articles = await buildArticles();
  const updates = buildUpdates();
  const portalItems = await buildPortal();
  const urls = writeSitemap();

  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });

  console.log(`[build] ${SITE_URL}`);
  console.log(share.available ? `[build] share images: ${share.converted} .avif converted to .jpg` : '[build] share images: "sharp" is not installed, so .avif images fall back to the default share image (run: npm install --save-dev sharp)');
  console.log(`[build] ${caseStudies} case studies, ${articles} articles, ${updates.podcasts} podcasts, ${updates.webinars} webinars, ${updates.opportunities} opportunities, ${portalItems} portal items`);
  console.log(`[build] ${written.length} files written, ${urls} URLs in sitemap.xml (${Date.now() - started} ms)`);
  if (unsupportedShareImages.size) {
    warn(`${unsupportedShareImages.size} image(s) are in a format WhatsApp, Facebook and LinkedIn can't show in link previews (e.g. .avif), so those pages share the default image. Add a .jpg copy of the image to fix a page's preview: ${[...unsupportedShareImages].join(', ')}`);
  }
  if (warnings.length) {
    console.log(`[build] ${warnings.length} note(s):`);
    for (const w of [...new Set(warnings)]) console.log('  - ' + w);
  }
}

main().catch(err => {
  console.error(err.message || err);
  process.exit(1);
});
