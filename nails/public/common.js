// Shared by the student site (app.js) and the admin panel (admin.js).
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>');

  // The small lesson-text format: ## / ### headings, - and 1. lists, > Tip: callouts, **bold**, *italic*.
  function renderText(md) {
    const lines = String(md || '').replace(/\r/g, '').split('\n');
    const out = [];
    let list = null, para = [];
    const flushPara = () => { if (para.length) { out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; } };
    const flushList = () => { if (list) { out.push(`<${list.tag}>` + list.items.map((i) => '<li>' + inline(i) + '</li>').join('') + `</${list.tag}>`); list = null; } };
    for (const raw of lines) {
      const line = raw.trim();
      let m;
      if (!line) { flushPara(); flushList(); continue; }
      if ((m = line.match(/^(#{2,3})\s+(.*)$/))) { flushPara(); flushList(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); continue; }
      if ((m = line.match(/^>\s*(?:(tip|warning|kenya|note)\s*:)?\s*(.*)$/i))) {
        flushPara(); flushList();
        const kind = (m[1] || 'note').toLowerCase();
        const label = { tip: 'Tip', warning: 'Careful', kenya: 'In Kenya', note: 'Note' }[kind];
        out.push(`<div class="callout ${kind}"><b class="k">${label}</b><p>${inline(m[2])}</p></div>`);
        continue;
      }
      if ((m = line.match(/^[-•]\s+(.*)$/))) { flushPara(); if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; } list.items.push(m[1]); continue; }
      if ((m = line.match(/^\d+[.)]\s+(.*)$/))) { flushPara(); if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; } list.items.push(m[1]); continue; }
      flushList();
      para.push(line);
    }
    flushPara(); flushList();
    return out.join('\n');
  }

  // Turn a pasted link into something we can show: a YouTube/Vimeo player, or a plain link.
  function videoInfo(url) {
    if (!url) return null;
    let u;
    try { u = new URL(url); } catch { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    const host = u.hostname.replace(/^www\.|^m\./, '');
    let id = null;
    if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (host.endsWith('youtube.com')) id = u.searchParams.get('v') || (u.pathname.match(/\/(?:embed|shorts|live)\/([\w-]{6,})/) || [])[1];
    if (id && /^[\w-]{6,20}$/.test(id)) return { kind: 'youtube', embed: 'https://www.youtube-nocookie.com/embed/' + id + '?rel=0', href: u.href, host: 'YouTube' };
    if (host === 'vimeo.com') {
      const v = (u.pathname.match(/^\/(\d+)/) || [])[1];
      if (v) return { kind: 'vimeo', embed: 'https://player.vimeo.com/video/' + v, href: u.href, host: 'Vimeo' };
    }
    if (host.includes('tiktok.com')) return { kind: 'link', href: u.href, host: 'TikTok' };
    if (host.includes('instagram.com')) return { kind: 'link', href: u.href, host: 'Instagram' };
    if (host.includes('drive.google.com')) return { kind: 'link', href: u.href, host: 'Google Drive' };
    return { kind: 'link', href: u.href, host };
  }

  const storage = {
    get(k, fallback) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };

  // ---------- data layer ----------
  // Real site: talks to server.js. Preview build (window.__SEED__ is set): keeps the course in this browser.
  const PREVIEW = typeof window.__SEED__ === 'object' && window.__SEED__ !== null;
  const PKEY = 'mna_preview_course';
  const previewCourse = () => storage.get(PKEY, null) || JSON.parse(JSON.stringify(window.__SEED__));
  const previewSave = (c) => storage.set(PKEY, c);
  const rid = () => Math.random().toString(16).slice(2, 14);

  async function http(method, url, body) {
    const res = await fetch(url, {
      method, credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'The server did not answer. Check your connection and try again.');
    return data;
  }

  const api = PREVIEW ? {
    preview: true,
    async course() { const c = previewCourse(); return { school: c.school, lessons: c.lessons.filter((l) => l.published) }; },
    async me() { return { admin: !!storage.get('mna_preview_admin', false) }; },
    async login() { storage.set('mna_preview_admin', true); return { ok: true }; },
    async logout() { storage.del('mna_preview_admin'); return { ok: true }; },
    async adminCourse() { return previewCourse(); },
    async createLesson(l) { const c = previewCourse(); const n = { ...l, id: rid() }; c.lessons.push(n); previewSave(c); return n; },
    async saveLesson(l) { const c = previewCourse(); const i = c.lessons.findIndex((x) => x.id === l.id); if (i >= 0) c.lessons[i] = l; previewSave(c); return l; },
    async deleteLesson(id) { const c = previewCourse(); c.lessons = c.lessons.filter((x) => x.id !== id); previewSave(c); return { ok: true }; },
    async saveOrder(ids) { const c = previewCourse(); const m = new Map(c.lessons.map((l) => [l.id, l])); c.lessons = [...ids.map((i) => m.get(i)).filter(Boolean), ...c.lessons.filter((l) => !ids.includes(l.id))]; previewSave(c); return { ok: true }; },
    async saveSchool(s) { const c = previewCourse(); c.school = s; previewSave(c); return s; },
    async importCourse(data) { previewSave({ school: data.school || previewCourse().school, lessons: data.lessons }); return { ok: true }; },
    async reset() { storage.del(PKEY); return { ok: true }; },
  } : {
    preview: false,
    course: () => http('GET', '/api/course'),
    me: () => http('GET', '/api/me'),
    login: (password) => http('POST', '/api/login', { password }),
    logout: () => http('POST', '/api/logout'),
    adminCourse: () => http('GET', '/api/admin/course'),
    createLesson: (l) => http('POST', '/api/admin/lessons', l),
    saveLesson: (l) => http('PUT', '/api/admin/lessons/' + encodeURIComponent(l.id), l),
    deleteLesson: (id) => http('DELETE', '/api/admin/lessons/' + encodeURIComponent(id)),
    saveOrder: (ids) => http('PUT', '/api/admin/order', { ids }),
    saveSchool: (s) => http('PUT', '/api/admin/school', s),
    importCourse: (data) => http('PUT', '/api/admin/import', data),
    reset: () => http('POST', '/api/admin/reset'),
  };

  // The brand mark: a polish drop shaped like a nail.
  const MARK = '<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="mk" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--lacquer)"/><stop offset="1" stop-color="var(--gold)"/></linearGradient></defs><path d="M16 2c6 0 10 5 10 11v9a8 8 0 0 1-8 8h-4a8 8 0 0 1-8-8v-9C6 7 10 2 16 2z" fill="url(#mk)"/><path d="M11 8c1.5-2 3-2.6 4.5-2.8" stroke="#fff" stroke-opacity=".7" stroke-width="2" fill="none" stroke-linecap="round"/></svg>';

  // "Maridadi Nail Academy" -> "<em>Maridadi</em> Nail Academy"
  const brandHtml = (name) => { const [first, ...rest] = String(name || '').split(' '); return `<em>${esc(first)}</em> ${esc(rest.join(' '))}`; };

  window.MNA = { esc, inline, renderText, videoInfo, storage, api, PREVIEW, MARK, brandHtml };
})();
