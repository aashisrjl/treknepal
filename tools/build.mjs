// Bundles the whole game (all modules + Three.js) into one self-contained HTML file: trek-nepal.html.
// Open it by double-clicking: no server, no internet needed.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const res = await build({
  entryPoints: ['src/main.js'], bundle: true, format: 'esm', target: 'es2022',
  minify: true, write: false, legalComments: 'none',
});
const js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = readFileSync('style.css', 'utf8');
let html = readFileSync('index.html', 'utf8');
html = html.replace(/<link rel="stylesheet" href="style.css" \/>/, () => `<style>\n${css}\n</style>`);
html = html.replace(/<script type="importmap">[\s\S]*?<\/script>\s*/, '');
// art files (textures, sky, characters) inlined as data: URLs, read by src/assets.js
const MIME = { mp3: 'audio/mpeg', json: 'application/json',  webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png', hdr: 'application/octet-stream', glb: 'model/gltf-binary' };
const assets = {};
(function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else { const ext = f.split('.').pop(); if (MIME[ext]) assets[p.replace(/\\/g, '/')] = `data:${MIME[ext]};base64,${readFileSync(p).toString('base64')}`; }
  }
})('assets');
const assetTag = `<script>window.__HIMAL_ASSETS=${JSON.stringify(assets)};</script>`;
html = html.replace(/<script type="module" src="src\/main.js"><\/script>/, () => `${assetTag}\n<script type="module">${js}</script>`);
writeFileSync('trek-nepal.html', html);
console.log(`trek-nepal.html written: ${(html.length / 1024 / 1024).toFixed(1)} MB (${Object.keys(assets).length} art files inlined)`);
// the same game as docs/index.html: GitHub Pages serves it (Settings → Pages → main, /docs); or drag the docs folder onto Netlify Drop, or zip it for itch.io
mkdirSync('docs', { recursive: true });
writeFileSync('docs/index.html', html);
console.log('docs/index.html written: ready for GitHub Pages or any free host');
