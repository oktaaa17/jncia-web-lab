import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DIST_DIR = path.resolve(process.cwd(), 'dist');
const INDEX_HTML_PATH = path.join(DIST_DIR, 'index.html');

const BUDGETS = {
  eagerJsMaxGzipBytes: 118 * 1024,
  eagerCssMaxGzipBytes: 10 * 1024,
  totalDistMaxRawBytes: 1100 * 1024,
};

const FORBIDDEN_EAGER_PATTERNS = [/chunk-junos-cli/i, /XtermView/i];

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(2)} kB`;
}

function collectFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath));
    } else if (entry.isFile() && !entry.name.endsWith('.gz')) {
      results.push(fullPath);
    }
  }
  return results;
}

function extractEagerAssetHrefs(html) {
  const js = new Set();
  const css = new Set();

  for (const match of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)) {
    const href = match[1];
    if (href && href.startsWith('/assets/')) js.add(href);
  }
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    const relMatch = tag.match(/\brel="([^"]+)"/i);
    const hrefMatch = tag.match(/\bhref="([^"]+)"/i);
    const rel = relMatch?.[1]?.toLowerCase() ?? '';
    const href = hrefMatch?.[1] ?? '';
    if (!href.startsWith('/assets/')) continue;
    if (rel === 'modulepreload') js.add(href);
    if (rel === 'stylesheet') css.add(href);
  }

  return { js: [...js].sort(), css: [...css].sort() };
}

function measureFile(filePath) {
  const buf = fs.readFileSync(filePath);
  return {
    raw: buf.length,
    gzip: zlib.gzipSync(buf, { level: 9 }).length,
  };
}

function main() {
  if (!fs.existsSync(INDEX_HTML_PATH)) {
    console.error(`FAIL: Missing ${INDEX_HTML_PATH}. Run "npm run build" first.`);
    process.exit(1);
  }

  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const eager = extractEagerAssetHrefs(html);
  const errors = [];

  for (const href of [...eager.js, ...eager.css]) {
    for (const pattern of FORBIDDEN_EAGER_PATTERNS) {
      if (pattern.test(href)) {
        errors.push(`Lazy chunk leaked into dist/index.html eager tags: ${href}`);
      }
    }
  }

  let eagerJsRaw = 0;
  let eagerJsGz = 0;
  console.log('Eager JS (loaded on initial page parse):');
  for (const href of eager.js) {
    const size = measureFile(path.join(DIST_DIR, href.slice(1)));
    eagerJsRaw += size.raw;
    eagerJsGz += size.gzip;
    console.log(`  ${href.padEnd(48)} ${formatKb(size.raw).padStart(10)} raw  ${formatKb(size.gzip).padStart(10)} gz`);
  }

  let eagerCssRaw = 0;
  let eagerCssGz = 0;
  console.log('Eager CSS:');
  for (const href of eager.css) {
    const size = measureFile(path.join(DIST_DIR, href.slice(1)));
    eagerCssRaw += size.raw;
    eagerCssGz += size.gzip;
    console.log(`  ${href.padEnd(48)} ${formatKb(size.raw).padStart(10)} raw  ${formatKb(size.gzip).padStart(10)} gz`);
  }

  const allFiles = collectFiles(DIST_DIR);
  let totalRaw = 0;
  let totalGz = 0;
  for (const file of allFiles) {
    const size = measureFile(file);
    totalRaw += size.raw;
    totalGz += size.gzip;
  }

  console.log('Totals:');
  console.log(`  Eager JS:   ${formatKb(eagerJsRaw)} raw / ${formatKb(eagerJsGz)} gz (budget <= ${formatKb(BUDGETS.eagerJsMaxGzipBytes)} gz)`);
  console.log(`  Eager CSS:  ${formatKb(eagerCssRaw)} raw / ${formatKb(eagerCssGz)} gz (budget <= ${formatKb(BUDGETS.eagerCssMaxGzipBytes)} gz)`);
  console.log(`  Total dist: ${formatKb(totalRaw)} raw / ${formatKb(totalGz)} gz (budget <= ${formatKb(BUDGETS.totalDistMaxRawBytes)} raw)`);

  if (eagerJsGz > BUDGETS.eagerJsMaxGzipBytes) {
    errors.push(`Eager JS gzip ${formatKb(eagerJsGz)} exceeds budget ${formatKb(BUDGETS.eagerJsMaxGzipBytes)}`);
  }
  if (eagerCssGz > BUDGETS.eagerCssMaxGzipBytes) {
    errors.push(`Eager CSS gzip ${formatKb(eagerCssGz)} exceeds budget ${formatKb(BUDGETS.eagerCssMaxGzipBytes)}`);
  }
  if (totalRaw > BUDGETS.totalDistMaxRawBytes) {
    errors.push(`Total dist raw ${formatKb(totalRaw)} exceeds budget ${formatKb(BUDGETS.totalDistMaxRawBytes)}`);
  }

  if (errors.length > 0) {
    console.error('\nBundle budget check FAILED:');
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  console.log('\nBundle budget check PASSED.');
}

main();
