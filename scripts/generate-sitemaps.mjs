import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();
const DIST = process.env.CI === 'true'
  ? path.join(ROOT, 'dist')
  : path.join(os.homedir(), '.astro-local-builds', 'retrograde-ring', 'dist');
const SITE = 'https://www.sfrattosicuro.it';

const EXCLUDE_PATHS = new Set([
  '/blog-astro-backup/',
  '/preview-sede/',
  '/cookie-policy.html',
  '/privacy.html',
  '/termini-condizioni.html',
  '/errore.html',
  '/grazie.html',
  '/landing/',
  '/landing-v2/',
  '/landing-v3/',
  '/landing-v4/',
  '/nuova-landing/'
]);

const EXTRA_URLS = ['/blog/'];

// Priority/changefreq hints per tipo di pagina
const PAGE_META = {
  '/': { priority: '1.0', changefreq: 'weekly' },
  '/chi-siamo/': { priority: '0.7', changefreq: 'monthly' },
  '/contatti/': { priority: '0.7', changefreq: 'monthly' },
  '/blog/': { priority: '0.8', changefreq: 'weekly' },
  _servizi: { priority: '0.9', changefreq: 'monthly' },
  _sedi: { priority: '0.8', changefreq: 'monthly' },
  _blog: { priority: '0.7', changefreq: 'monthly' },
  _default: { priority: '0.6', changefreq: 'monthly' }
};

function getPageMeta(urlPath) {
  if (PAGE_META[urlPath]) return PAGE_META[urlPath];
  if (urlPath.startsWith('/servizi/')) return PAGE_META._servizi;
  if (urlPath.startsWith('/sedi/')) return PAGE_META._sedi;
  if (urlPath.startsWith('/blog/') && urlPath !== '/blog/') return PAGE_META._blog;
  return PAGE_META._default;
}

const xmlEscape = (value) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

async function walk(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else files.push(full);
  }
  return files;
}

function toUrlPath(distFile) {
  const rel = distFile.replace(/\\/g, '/').split('/dist/')[1];
  if (!rel) return null;
  if (rel === 'index.html') return '/';
  if (rel.endsWith('/index.html')) return `/${rel.slice(0, -'index.html'.length)}`;
  if (rel.endsWith('.html')) return `/${rel}`;
  return null;
}

function normalizePath(urlPath) {
  if (!urlPath) return null;
  let p = urlPath;
  if (!p.startsWith('/')) p = `/${p}`;
  if (p.endsWith('/index.html')) p = p.slice(0, -'index.html'.length);
  if (p.endsWith('index.html')) p = p.replace('index.html', '');
  if (p !== '/' && !p.includes('.html') && !p.endsWith('/')) p += '/';
  return p;
}

function buildUrlset(entries) {
  const items = entries
    .map(({ url, lastmod, priority, changefreq }) =>
      `  <url>\n    <loc>${xmlEscape(`${SITE}${url}`)}</loc>\n${lastmod ? `    <lastmod>${lastmod}</lastmod>\n` : ''}    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>\n  </url>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items}\n</urlset>\n`;
}

function buildBlogRobots() {
  return `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`;
}

// Data vera della pagina, dai suoi dati strutturati (articoli e pubblicazioni). Mai la data della
// pubblicazione del sito: uguale per tutte le pagine, Google la ignora. Senza una data certa si omette.
async function realDate(htmlFile) {
  const html = await fs.readFile(htmlFile, 'utf8');
  return html.match(/"dateModified"\s*:\s*"(\d{4}-\d{2}-\d{2})/)?.[1];
}

async function main() {
  const htmlFiles = (await walk(DIST)).filter((f) => f.endsWith('.html'));
  const pageUrls = new Set();
  const blogUrls = new Set();
  const dates = new Map();

  for (const f of htmlFiles) {
    const p = normalizePath(toUrlPath(f));
    if (!p || EXCLUDE_PATHS.has(p)) continue;
    const date = await realDate(f);
    if (date) dates.set(p, date);
    if (p.startsWith('/blog/') && p !== '/blog/') {
      blogUrls.add(p);
      continue;
    }
    pageUrls.add(p);
  }

  for (const extra of EXTRA_URLS) pageUrls.add(normalizePath(extra));

  const sortedPages = [...pageUrls].sort((a, b) => a.localeCompare(b));
  const sortedBlog = [...blogUrls].sort((a, b) => a.localeCompare(b));
  // L'elenco degli articoli cambia quando cambia il più recente.
  const newest = sortedBlog.map((u) => dates.get(u)).filter(Boolean).sort().pop();
  if (newest) dates.set('/blog/', newest);

  const pageEntries = sortedPages.map((url) => ({
    url,
    lastmod: dates.get(url),
    ...getPageMeta(url)
  }));

  const blogEntries = sortedBlog.map((url) => ({
    url,
    lastmod: dates.get(url),
    ...getPageMeta(url)
  }));

  const allEntries = [...pageEntries, ...blogEntries];
  await fs.writeFile(path.join(DIST, 'sitemap.xml'), buildUrlset(allEntries), 'utf8');

  const blogDir = path.join(DIST, 'blog');
  await fs.mkdir(blogDir, { recursive: true });
  await fs.writeFile(path.join(blogDir, 'robots.txt'), buildBlogRobots(), 'utf8');

  const staleFiles = [
    path.join(DIST, 'sitemap-pages.xml'),
    path.join(blogDir, 'post-sitemap.xml'),
    path.join(blogDir, 'sitemap_index.xml'),
    path.join(DIST, 'sitemap-index.xml')
  ];
  for (const staleFile of staleFiles) {
    try { await fs.access(staleFile); await fs.unlink(staleFile); } catch { /* ignore */ }
  }

  const withDate = allEntries.filter((e) => e.lastmod).length;
  console.log(`✅ Generated sitemap.xml (${allEntries.length} urls: ${sortedPages.length} pages + ${sortedBlog.length} blog posts, ${withDate} with real lastmod)`);
}

main().catch((err) => {
  console.error('❌ sitemap generation failed:', err);
  process.exit(1);
});
