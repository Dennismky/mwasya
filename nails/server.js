// Maridadi Nail Academy: a tiny server with no dependencies.
// Run:  ADMIN_PASSWORD="your-secret" node server.js
// Students:  http://localhost:4000      Admin:  http://localhost:4000/admin

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { seedCourse } from './seed.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'course.json');
const PORT = Number(process.env.PORT) || 4000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update('maridadi:' + ADMIN_PASSWORD).digest('hex');
const SESSION_HOURS = 12;

if (!ADMIN_PASSWORD) {
  console.warn('\n  ADMIN_PASSWORD is not set, so admin login is switched off.');
  console.warn('  Start with:  ADMIN_PASSWORD="choose-a-strong-one" node server.js\n');
}

// ---------- storage ----------
function loadCourse() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const fresh = seedCourse();
    saveCourse(fresh);
    return fresh;
  }
}
function saveCourse(c) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(c, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}
let course = loadCourse();

// ---------- validation ----------
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
function cleanUrl(v) {
  const s = str(v, 500);
  if (!s) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch { return ''; }
}
function cleanLesson(input, id) {
  const quiz = Array.isArray(input.quiz) ? input.quiz.slice(0, 5) : [];
  return {
    id,
    section: input.section === 'art' ? 'art' : 'course',
    title: str(input.title, 120) || 'Untitled lesson',
    summary: str(input.summary, 300),
    duration: str(input.duration, 30),
    videoUrl: cleanUrl(input.videoUrl),
    linkLabel: str(input.linkLabel, 80),
    body: str(input.body, 40000),
    published: input.published !== false,
    quiz: quiz.map((q) => {
      const options = (Array.isArray(q.options) ? q.options : []).slice(0, 4).map((o) => str(o, 200));
      const answer = Number.isInteger(q.answer) && q.answer >= 0 && q.answer < options.length ? q.answer : 0;
      return { q: str(q.q, 300), options, answer, explain: str(q.explain, 500) };
    }),
  };
}
function cleanSchool(s) {
  return {
    name: str(s.name, 80) || 'Maridadi Nail Academy',
    tagline: str(s.tagline, 160),
    email: str(s.email, 120),
    phone: str(s.phone, 40),
    whatsapp: str(s.whatsapp, 40),
    location: str(s.location, 120),
    instagram: str(s.instagram, 80),
    about: str(s.about, 3000),
  };
}
const newId = () => crypto.randomBytes(6).toString('hex');

// ---------- sessions (signed cookie) ----------
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return body + '.' + mac;
}
function verify(token) {
  if (!token || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const good = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (mac.length !== good.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}
function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const isAdmin = (req) => !!verify(cookies(req).mna_admin);
function passwordOk(given) {
  if (!ADMIN_PASSWORD || typeof given !== 'string') return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}
const attempts = new Map(); // ip -> {count, until}
function tooMany(ip) {
  const a = attempts.get(ip);
  return a && a.count >= 5 && a.until > Date.now();
}
function failed(ip) {
  const a = attempts.get(ip) || { count: 0, until: 0 };
  if (a.until < Date.now()) a.count = 0;
  a.count++;
  a.until = Date.now() + 10 * 60 * 1000;
  attempts.set(ip, a);
}

// ---------- http helpers ----------
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https:; frame-src https://www.youtube-nocookie.com https://player.vimeo.com; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
};
function send(res, status, data, headers = {}) {
  const body = typeof data === 'string' ? data : JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': typeof data === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
    ...headers,
  });
  res.end(body);
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 2_000_000) { reject(new Error('too big')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}')); } catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}
const publicCourse = () => ({ school: course.school, lessons: course.lessons.filter((l) => l.published) });

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.webp': 'image/webp',
};
function serveStatic(req, res, pathname) {
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/admin' || pathname === '/admin/') pathname = '/admin.html';
  const file = path.normalize(path.join(PUBLIC, decodeURIComponent(pathname)));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden');
  fs.readFile(file, (err, buf) => {
    if (err) {
      // Unknown page: send the student app (it handles its own #routes).
      return fs.readFile(path.join(PUBLIC, 'index.html'), (e2, html) =>
        e2 ? send(res, 404, 'Not found') : (res.writeHead(200, { 'Content-Type': TYPES['.html'], ...SECURITY_HEADERS }), res.end(html)));
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
    res.end(buf);
  });
}

// ---------- routes ----------
async function api(req, res, pathname) {
  const m = req.method;
  const ip = req.socket.remoteAddress || '';

  if (m === 'GET' && pathname === '/api/course') return send(res, 200, publicCourse());

  if (m === 'POST' && pathname === '/api/login') {
    if (tooMany(ip)) return send(res, 429, { error: 'Too many tries. Wait 10 minutes and try again.' });
    const { password } = await readJson(req);
    if (!ADMIN_PASSWORD) return send(res, 503, { error: 'Admin login is off: set ADMIN_PASSWORD when starting the server.' });
    if (!passwordOk(password)) { failed(ip); return send(res, 401, { error: 'Wrong password.' }); }
    attempts.delete(ip);
    const token = sign({ role: 'admin', exp: Date.now() + SESSION_HOURS * 3600 * 1000 });
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return send(res, 200, { ok: true }, { 'Set-Cookie': `mna_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}${secure}` });
  }
  if (m === 'POST' && pathname === '/api/logout')
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'mna_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
  if (m === 'GET' && pathname === '/api/me') return send(res, 200, { admin: isAdmin(req) });

  // Everything below is admin-only.
  if (!isAdmin(req)) return send(res, 401, { error: 'Please log in as admin.' });

  if (m === 'GET' && pathname === '/api/admin/course') return send(res, 200, course);

  if (m === 'POST' && pathname === '/api/admin/lessons') {
    const lesson = cleanLesson(await readJson(req), newId());
    course.lessons.push(lesson);
    saveCourse(course);
    return send(res, 201, lesson);
  }
  const lm = pathname.match(/^\/api\/admin\/lessons\/([a-z0-9-]+)$/);
  if (lm) {
    const i = course.lessons.findIndex((l) => l.id === lm[1]);
    if (i < 0) return send(res, 404, { error: 'Lesson not found.' });
    if (m === 'PUT') {
      course.lessons[i] = cleanLesson(await readJson(req), lm[1]);
      saveCourse(course);
      return send(res, 200, course.lessons[i]);
    }
    if (m === 'DELETE') {
      course.lessons.splice(i, 1);
      saveCourse(course);
      return send(res, 200, { ok: true });
    }
  }
  if (m === 'PUT' && pathname === '/api/admin/order') {
    const { ids } = await readJson(req);
    if (!Array.isArray(ids)) return send(res, 400, { error: 'ids must be a list.' });
    const byId = new Map(course.lessons.map((l) => [l.id, l]));
    const ordered = ids.map((id) => byId.get(id)).filter(Boolean);
    const rest = course.lessons.filter((l) => !ids.includes(l.id));
    course.lessons = [...ordered, ...rest];
    saveCourse(course);
    return send(res, 200, { ok: true });
  }
  if (m === 'PUT' && pathname === '/api/admin/school') {
    course.school = cleanSchool(await readJson(req));
    saveCourse(course);
    return send(res, 200, course.school);
  }
  if (m === 'PUT' && pathname === '/api/admin/import') {
    const data = await readJson(req);
    if (!data || !Array.isArray(data.lessons)) return send(res, 400, { error: 'That file is not a course backup.' });
    course = {
      school: cleanSchool(data.school || {}),
      lessons: data.lessons.map((l) => cleanLesson(l, /^[a-z0-9-]{1,40}$/.test(l.id) ? l.id : newId())),
    };
    saveCourse(course);
    return send(res, 200, { ok: true });
  }
  if (m === 'POST' && pathname === '/api/admin/reset') {
    course = seedCourse();
    saveCourse(course);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Unknown request.' });
}

http
  .createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    try {
      if (pathname.startsWith('/api/')) return await api(req, res, pathname);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      serveStatic(req, res, pathname);
    } catch (e) {
      send(res, 400, { error: e.message === 'too big' ? 'That is too large.' : 'Something in that request was not right.' });
    }
  })
  .listen(PORT, () => console.log(`Maridadi Nail Academy on http://localhost:${PORT}  (admin: /admin)`));
