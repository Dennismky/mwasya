// Builds a self-contained preview of the site (no server needed) into preview/.
// The preview keeps the course in the browser, so admin edits there are only for trying things out.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedCourse } from '../seed.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = (f) => fs.readFileSync(path.join(root, 'public', f), 'utf8');
const out = process.argv[2] || path.join(root, 'preview');
fs.mkdirSync(out, { recursive: true });

const seed = `<script>window.__SEED__ = ${JSON.stringify(seedCourse()).replace(/</g, '\\u003c')};</script>`;
const inline = (html, { page }) => {
  html = html
    .replace('<link rel="stylesheet" href="styles.css">', `<style>${pub('styles.css')}</style>`)
    .replace('<link rel="stylesheet" href="admin.css">', `<style>${pub('admin.css')}</style>`)
    .replace(/<link rel="icon"[^>]*>\n?/, '')
    .replace('<script src="common.js"></script>', `${seed}\n<script>${pub('common.js')}</script>`)
    .replace('<script src="app.js"></script>', () => `<script>${pub('app.js')}</script>`)
    .replace('<script src="admin.js"></script>', () => `<script>${pub('admin.js')}</script>`);
  if (page) {
    // The main artifact page gets its own document skeleton at publish time.
    const head = html.match(/<head>([\s\S]*?)<\/head>/)[1].replace(/<meta charset[^>]*>\n?|<meta name="viewport"[^>]*>\n?/g, '');
    const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1];
    html = head + body;
  }
  return html;
};
fs.writeFileSync(path.join(out, 'index.html'), inline(pub('index.html'), { page: true }));
fs.writeFileSync(path.join(out, 'admin.html'), inline(pub('admin.html'), { page: false }));
console.log('Preview written to', out);
