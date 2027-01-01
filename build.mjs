#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.join(ROOT, 'src');
const DIST_DIR = path.join(ROOT, 'dist');
const ASSETS_DIR = path.join(ROOT, 'assets');
const UPLOAD_DIR = '/home/antigravity/upload/ed23ee13-2b93-4988-ade3-a571b91bcc31';

const CAST = [
  { id: 'brian', label: 'BS', bg: '#2B4263', fg: '#F4C95D' },
  { id: 'sam', label: 'SS', bg: '#4E3859', fg: '#F9D98C' },
  { id: 'hasan', label: 'HR', bg: '#5B392B', fg: '#FFD678' },
  { id: 'daneen', label: 'DR', bg: '#244A47', fg: '#F4C95D' },
];

const JS_ORDER = ['config.js', 'audio.js', 'renderer.js', 'engine.js', 'ui.js'];
const EXTS = ['.jpg', '.jpeg', '.png', '.webp'];

function findPortraitFile(id) {
  const dirs = [ROOT, ASSETS_DIR, UPLOAD_DIR];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const ext of EXTS) {
      const target = `${id}${ext}`.toLowerCase();
      const hit = entries.find((name) => name.toLowerCase() === target);
      if (hit) {
        return path.join(dir, hit);
      }
    }
  }
  return null;
}

function makeMonogramSvg(member) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs><radialGradient id="g" cx="50%" cy="35%" r="70%"><stop offset="0%" stop-color="#3E587D"/><stop offset="100%" stop-color="${member.bg}"/></radialGradient></defs><rect width="256" height="256" fill="url(#g)"/><circle cx="128" cy="128" r="112" fill="none" stroke="${member.fg}" stroke-width="6" opacity="0.45"/><text x="128" y="150" text-anchor="middle" font-family="system-ui,sans-serif" font-size="92" font-weight="800" fill="${member.fg}">${member.label}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

function compressPortrait(filePath) {
  try {
    const py = [
      'import sys, base64, io',
      'from PIL import Image, ImageOps',
      'im = Image.open(sys.argv[1]).convert("RGB")',
      'im = ImageOps.fit(im, (256, 256), method=Image.Resampling.LANCZOS, centering=(0.5, 0.25))',
      'buf = io.BytesIO()',
      'im.save(buf, format="JPEG", quality=82, optimize=True)',
      'sys.stdout.write(base64.b64encode(buf.getvalue()).decode("ascii"))',
    ].join('\n');
    const b64 = execFileSync('python3', ['-c', py, filePath], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    }).trim();
    if (b64.length > 0) {
      return `data:image/jpeg;base64,${b64}`;
    }
  } catch (err) {
    console.warn(`PIL resize fallback for ${filePath}:`, err.message);
  }
  const ext = path.extname(filePath).toLowerCase();
  const mime =
    ext === '.webp'
      ? 'image/webp'
      : ext === '.png'
        ? 'image/png'
        : 'image/jpeg';
  const raw = fs.readFileSync(filePath);
  return `data:${mime};base64,${raw.toString('base64')}`;
}

function stripModuleSyntax(source) {
  return source
    .replace(/^\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]\.\/[^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*export\s+default\s+/gm, '')
    .replace(/^\s*export\s+(?=(?:const|let|var|function|async\s+function|class)\b)/gm, '');
}

function main() {
  fs.mkdirSync(DIST_DIR, { recursive: true });

  const portraits = {};
  const portraitStats = [];
  for (const member of CAST) {
    const file = findPortraitFile(member.id);
    if (file) {
      portraits[member.id] = compressPortrait(file);
      portraitStats.push(`${member.id}: ${path.basename(file)} (${Math.round(portraits[member.id].length / 1024)}KB b64)`);
    } else {
      portraits[member.id] = makeMonogramSvg(member);
      portraitStats.push(`${member.id}: SVG monogram fallback`);
    }
  }

  const template = fs.readFileSync(path.join(SRC_DIR, 'template.html'), 'utf8');
  const css = fs.readFileSync(path.join(SRC_DIR, 'styles.css'), 'utf8');

  const chunks = [];
  for (const file of JS_ORDER) {
    const full = path.join(SRC_DIR, file);
    const code = fs.readFileSync(full, 'utf8');
    chunks.push(`/* === ${file} === */\n${stripModuleSyntax(code)}`);
  }

  const portraitsJs = `const PORTRAITS = Object.freeze(${JSON.stringify(portraits)});`;
  const bundledJs = `'use strict';\n(() => {\n${portraitsJs}\n\n${chunks.join('\n\n')}\n})();\n`;

  // Syntax check compiled JS
  new vm.Script(bundledJs, { filename: 'operation-midnight.bundle.js' });

  const outHtml = template
    .replace('/*__INLINE_CSS__*/', () => css)
    .replace('/*__INLINE_PORTRAITS__*/', () => '')
    .replace('/*__INLINE_JS__*/', () => bundledJs);

  // Offline audit: ensure no external http(s) references except SVG xmlns
  const badUrls = [];
  const urlRe = /https?:\/\/[^\s"'`)>]+/gi;
  let match;
  while ((match = urlRe.exec(outHtml)) !== null) {
    const u = match[0];
    if (!u.startsWith('http://www.w3.org/2000/svg')) {
      badUrls.push(u);
    }
  }
  if (badUrls.length > 0) {
    throw new Error(`External URLs detected in offline bundle: ${[...new Set(badUrls)].join(', ')}`);
  }

  const outPath = path.join(DIST_DIR, 'operation-midnight.html');
  fs.writeFileSync(outPath, outHtml, 'utf8');

  const docsDir = path.join(ROOT, 'docs');
  fs.mkdirSync(docsDir, { recursive: true });
  const pagesPath = path.join(docsDir, 'index.html');
  fs.writeFileSync(pagesPath, outHtml, 'utf8');
  fs.writeFileSync(path.join(docsDir, '.nojekyll'), '', 'utf8');

  const sizeKB = (Buffer.byteLength(outHtml, 'utf8') / 1024).toFixed(1);
  console.log(`Built ${path.relative(ROOT, outPath)} & ${path.relative(ROOT, pagesPath)} (${sizeKB} KB)`);
  console.log('Portraits:', portraitStats.join(' | '));
}

main();
