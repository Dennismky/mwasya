// Admin panel: log in, edit lessons (link, text, 5 questions), arrange steps, school details, backups.
(function () {
  const { esc, renderText, videoInfo, api, MARK, brandHtml, PREVIEW } = window.MNA;
  const root = document.getElementById('admin-app');
  const SECTIONS = [['course', 'Course steps'], ['art', 'Nail Art']];
  let course = null, tab = 'lessons', selected = null, draft = null, dirty = false, pendingSwitch = null, textMode = 'write';

  // ---------- helpers ----------
  const $ = (s, el = document) => el.querySelector(s);
  const toastEl = document.getElementById('toast');
  let toastTimer;
  function toast(msg, bad) {
    toastEl.textContent = msg; toastEl.className = 'toast' + (bad ? ' bad' : ''); toastEl.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (toastEl.hidden = true), 3200);
  }
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const blankQ = () => ({ q: '', options: ['', '', '', ''], answer: 0, explain: '' });
  function normalise(l) {
    const d = clone(l);
    d.quiz = (d.quiz || []).slice(0, 5);
    while (d.quiz.length < 5) d.quiz.push(blankQ());
    d.quiz.forEach((q) => { q.options = (q.options || []).slice(0, 4); while (q.options.length < 4) q.options.push(''); });
    return d;
  }
  const completeQs = (l) => (l.quiz || []).filter((q) => q.q && q.options.filter(Boolean).length >= 2 && q.options[q.answer]).length;
  // What we send to the server: drop empty option slots but keep the right answer pointing at the same option.
  function packed(d) {
    const out = clone(d);
    out.quiz = d.quiz.filter((q) => q.q.trim()).map((q) => {
      const keep = q.options.map((o, i) => [o.trim(), i]).filter(([o]) => o);
      return { q: q.q.trim(), options: keep.map(([o]) => o), answer: Math.max(0, keep.findIndex(([, i]) => i === q.answer)), explain: q.explain.trim() };
    });
    return out;
  }
  const inSection = (s) => course.lessons.filter((l) => l.section === s);

  // ---------- login ----------
  function brand() {
    document.getElementById('brand').innerHTML = MARK + `<span class="brand-name">${brandHtml(course?.school?.name || 'Maridadi Nail Academy')}</span>`;
  }
  function loginView() {
    document.getElementById('admin-nav').hidden = true;
    root.innerHTML = `<form class="login" id="login">
      <div class="eyebrow">Admin</div>
      <h1>Welcome back</h1>
      ${PREVIEW ? '<p class="muted" style="margin:0">This is the preview, so no password is needed.</p>' :
        `<label class="field"><span>Admin password</span><input type="password" id="pw" autocomplete="current-password" required></label>`}
      <p class="err" id="login-err"></p>
      <button class="btn btn-primary" type="submit">${PREVIEW ? 'Enter admin' : 'Log in'}</button>
    </form>`;
    $('#login').addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api.login(PREVIEW ? '' : $('#pw').value); start(); }
      catch (err) { $('#login-err').textContent = err.message; }
    });
    $('#pw')?.focus();
  }

  async function start() {
    try { course = await api.adminCourse(); }
    catch (e) { return loginView(); }
    document.getElementById('admin-nav').hidden = false;
    brand();
    if (!selected && course.lessons[0]) select(course.lessons[0].id, true);
    render();
  }

  // ---------- layout ----------
  function render() {
    root.innerHTML = `<div class="wrap">
      <div class="tabs" role="tablist">
        ${[['lessons', 'Lessons'], ['school', 'School details'], ['backup', 'Backup']].map(([k, n]) =>
          `<button role="tab" type="button" data-tab="${k}" aria-selected="${tab === k}">${n}</button>`).join('')}
      </div>
      <div id="tab-body"></div>
    </div>`;
    root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      if (dirty && tab === 'lessons' && b.dataset.tab !== 'lessons') { toast('Save or discard your lesson changes first.', true); return; }
      tab = b.dataset.tab; render();
    }));
    if (tab === 'lessons') lessonsTab();
    else if (tab === 'school') schoolTab();
    else backupTab();
  }

  // ---------- lessons ----------
  function select(id, quiet) {
    const l = course.lessons.find((x) => x.id === id);
    selected = l ? id : null;
    draft = l ? normalise(l) : null;
    dirty = false; pendingSwitch = null;
    if (!quiet) lessonsTab();
  }

  function lessonsTab() {
    const body = $('#tab-body');
    body.innerHTML = `<div class="board">
      <aside class="side" aria-label="Lessons">
        ${SECTIONS.map(([s, name]) => `<h3>${name}</h3>
          <ol class="items" data-section="${s}">${inSection(s).map((l, i, arr) => itemHtml(l, i, arr.length)).join('') || '<li class="muted" style="font-size:.85rem;padding:4px">No lessons yet</li>'}</ol>`).join('')}
        <button class="btn btn-primary btn-sm add" type="button" id="add">+ Add a lesson</button>
      </aside>
      <section class="editor" id="editor">${draft ? editorHtml() : '<p class="muted">Pick a lesson on the left, or add a new one.</p>'}</section>
    </div>`;
    wireList();
    if (draft) wireEditor();
  }

  function itemHtml(l, i, n) {
    const qs = completeQs(l);
    return `<li class="item ${l.id === selected ? 'active' : ''}" data-id="${esc(l.id)}" draggable="true">
      <span class="grip" title="Drag to move" aria-hidden="true">⠿</span>
      <span class="n">${i + 1}</span>
      <span class="ti">${esc(l.title)}<small>${l.published ? '' : '<span class="badge">Draft</span>'}${qs < 5 ? `<span class="badge warn">${qs}/5 questions</span>` : `${esc(l.duration || '')}`}</small></span>
      <span class="mv"><button type="button" data-move="-1" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>↑</button><button type="button" data-move="1" aria-label="Move down" ${i === n - 1 ? 'disabled' : ''}>↓</button></span>
    </li>`;
  }

  async function saveOrder() {
    try { await api.saveOrder(course.lessons.map((l) => l.id)); toast('Order saved'); }
    catch (e) { toast(e.message, true); }
  }
  function moveWithin(id, delta) {
    const l = course.lessons.find((x) => x.id === id);
    const sec = inSection(l.section);
    const i = sec.indexOf(l), j = i + delta;
    if (j < 0 || j >= sec.length) return;
    const a = course.lessons.indexOf(sec[i]), b = course.lessons.indexOf(sec[j]);
    [course.lessons[a], course.lessons[b]] = [course.lessons[b], course.lessons[a]];
    lessonsTab(); saveOrder();
  }
  function moveBefore(id, beforeId, section) {
    const l = course.lessons.find((x) => x.id === id);
    if (!l || id === beforeId) return;
    if (l.section !== section) { toast('To move a lesson to the other section, change "Section" in the editor.', true); return; }
    course.lessons.splice(course.lessons.indexOf(l), 1);
    if (beforeId) course.lessons.splice(course.lessons.findIndex((x) => x.id === beforeId), 0, l);
    else { const sec = inSection(section); const last = sec[sec.length - 1]; course.lessons.splice(last ? course.lessons.indexOf(last) + 1 : course.lessons.length, 0, l); }
    lessonsTab(); saveOrder();
  }

  function wireList() {
    let dragId = null;
    root.querySelectorAll('.item').forEach((li) => {
      li.addEventListener('click', (e) => {
        const mv = e.target.closest('[data-move]');
        if (mv) { e.stopPropagation(); return moveWithin(li.dataset.id, Number(mv.dataset.move)); }
        if (li.dataset.id === selected) return;
        if (dirty && pendingSwitch !== li.dataset.id) { pendingSwitch = li.dataset.id; toast('You have unsaved changes. Save them, or click the lesson again to discard.', true); return; }
        select(li.dataset.id);
      });
      li.addEventListener('dragstart', (e) => { dragId = li.dataset.id; li.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); });
      li.addEventListener('dragend', () => { li.classList.remove('dragging'); root.querySelectorAll('.drop-above').forEach((x) => x.classList.remove('drop-above')); });
      li.addEventListener('dragover', (e) => { e.preventDefault(); root.querySelectorAll('.drop-above').forEach((x) => x.classList.remove('drop-above')); li.classList.add('drop-above'); });
      li.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); moveBefore(dragId, li.dataset.id, li.parentElement.dataset.section); });
    });
    root.querySelectorAll('.items').forEach((ol) => {
      ol.addEventListener('dragover', (e) => e.preventDefault());
      ol.addEventListener('drop', (e) => { e.preventDefault(); moveBefore(dragId, null, ol.dataset.section); });
    });
    $('#add').addEventListener('click', addLesson);
  }

  async function addLesson() {
    if (dirty) { toast('Save or discard your changes first.', true); return; }
    const section = course.lessons.find((l) => l.id === selected)?.section || 'course';
    try {
      const l = await api.createLesson({ section, title: 'New lesson', summary: '', duration: '', videoUrl: '', linkLabel: '', body: '## Introduction\n\nWrite your lesson here.', published: false, quiz: [] });
      course.lessons.push(l);
      select(l.id);
      toast('Lesson added as a draft. Students will not see it until you tick "Show to students".');
      $('#f-title')?.select();
    } catch (e) { toast(e.message, true); }
  }

  // ---------- editor ----------
  function linkInfo(url) {
    if (!url) return '<b>No link yet</b><span>Paste a YouTube, Vimeo, TikTok, Instagram or Google Drive link above. You can leave it empty for a text-only lesson.</span>';
    const v = videoInfo(url);
    if (!v) return '<b>Check this link</b><span>That does not look like a web link. It should start with https://</span>';
    const how = v.embed ? `${v.host} video: it plays inside the lesson.` : `${v.host} link: students get a button that opens it in a new tab.`;
    return `<b>Current link</b><a href="${esc(v.href)}" target="_blank" rel="noopener noreferrer">${esc(v.href)}</a><span>${esc(how)}</span>`;
  }

  function editorHtml() {
    const d = draft;
    const list = inSection(course.lessons.find((l) => l.id === d.id)?.section || d.section);
    const pos = list.findIndex((l) => l.id === d.id) + 1;
    return `
      <div class="editor-head">
        <div><div class="eyebrow">${d.section === 'art' ? 'Nail Art' : 'Course'} · step ${pos}</div><h2 id="ed-title">${esc(d.title || 'Untitled lesson')}</h2></div>
        <a class="btn btn-ghost btn-sm" href="index.html#lesson-${esc(d.id)}" target="_blank" rel="noopener">See it as a student</a>
      </div>

      <div class="grid3">
        <label class="field"><span>Lesson title</span><input type="text" id="f-title" data-k="title" value="${esc(d.title)}" maxlength="120"></label>
        <label class="field"><span>Section</span><select id="f-section" data-k="section">${SECTIONS.map(([k, n]) => `<option value="${k}" ${d.section === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label class="field"><span>Time to read</span><input type="text" id="f-duration" data-k="duration" value="${esc(d.duration)}" placeholder="20 min" maxlength="30"></label>
      </div>
      <label class="field"><span>Short summary</span><textarea id="f-summary" data-k="summary" rows="2" maxlength="300" placeholder="One or two sentences shown on the course map and at the top of the lesson.">${esc(d.summary)}</textarea></label>
      <label class="check"><input type="checkbox" id="f-published" data-k="published" ${d.published ? 'checked' : ''}> Show to students</label>

      <div class="group">
        <h3>Video or link</h3>
        <div class="grid2">
          <label class="field"><span>Paste the link</span><input type="url" id="f-video" data-k="videoUrl" value="${esc(d.videoUrl)}" placeholder="https://www.youtube.com/watch?v=..."></label>
          <label class="field"><span>Button text (optional)</span><input type="text" id="f-linklabel" data-k="linkLabel" value="${esc(d.linkLabel)}" placeholder="Watch the demo video" maxlength="80"></label>
        </div>
        <div class="linkinfo" id="linkinfo">${linkInfo(d.videoUrl)}</div>
      </div>

      <div class="group">
        <div class="editor-head"><h3>Lesson text</h3>
          <span class="seg" role="group" aria-label="Lesson text view"><button type="button" data-mode="write" aria-pressed="${textMode === 'write'}">Write</button><button type="button" data-mode="preview" aria-pressed="${textMode === 'preview'}">Preview</button></span></div>
        <div class="help">Formatting: <code>## Heading</code> <code>### Small heading</code> <code>- bullet</code> <code>1. step</code> <code>**bold**</code> <code>*italic*</code> <code>&gt; Tip: …</code> <code>&gt; Warning: …</code> <code>&gt; Kenya: …</code> · Leave an empty line between paragraphs.</div>
        <label class="field" ${textMode === 'preview' ? 'hidden' : ''} id="body-wrap"><span class="sr" hidden>Lesson text</span><textarea class="body-text" id="f-body" data-k="body" aria-label="Lesson text">${esc(d.body)}</textarea></label>
        <div class="text-preview prose" id="body-preview" ${textMode === 'write' ? 'hidden' : ''}>${renderText(d.body)}</div>
      </div>

      <div class="group">
        <div class="editor-head"><h3>Quiz: 5 questions</h3><span class="muted" id="qstatus">${completeQs(d)}/5 ready</span></div>
        <p class="qhint">Write the question and up to four answers. Tick the circle next to the right answer. The explanation shows after students check their score.</p>
        ${d.quiz.map((q, qi) => `<div class="qcard" data-qi="${qi}">
          <div class="qtop"><b>Question ${qi + 1}</b></div>
          <label class="field"><span hidden>Question ${qi + 1}</span><input type="text" id="q${qi}-text" data-q="q" value="${esc(q.q)}" placeholder="Type question ${qi + 1}" aria-label="Question ${qi + 1}" maxlength="300"></label>
          ${q.options.map((o, oi) => `<div class="optrow ${q.answer === oi ? 'is-right' : ''}">
            <input type="radio" name="right-${qi}" id="q${qi}-r${oi}" value="${oi}" ${q.answer === oi ? 'checked' : ''} aria-label="Answer ${'ABCD'[oi]} is the right one">
            <input type="text" class="input" id="q${qi}-o${oi}" data-o="${oi}" value="${esc(o)}" placeholder="Answer ${'ABCD'[oi]}${oi > 1 ? ' (optional)' : ''}" aria-label="Question ${qi + 1}, answer ${'ABCD'[oi]}" maxlength="200">
          </div>`).join('')}
          <label class="field"><span>Explanation</span><input type="text" id="q${qi}-ex" data-q="explain" value="${esc(q.explain)}" placeholder="Why this answer is right" maxlength="500"></label>
        </div>`).join('')}
      </div>

      <div class="savebar">
        <span class="state" id="state">All changes saved</span>
        <button class="btn btn-danger btn-sm" type="button" id="delete">Delete lesson</button>
        <button class="btn btn-ghost btn-sm" type="button" id="discard" hidden>Discard changes</button>
        <button class="btn btn-primary" type="button" id="save">Save lesson</button>
      </div>`;
  }

  function markDirty() {
    dirty = true; pendingSwitch = null;
    const st = $('#state'); st.textContent = 'Unsaved changes'; st.classList.add('dirty');
    $('#discard').hidden = false;
    $('#qstatus').textContent = completeQs(packed(draft)) + '/5 ready';
  }

  function wireEditor() {
    const ed = $('#editor');
    ed.querySelectorAll('[data-k]').forEach((el) => el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', () => {
      draft[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value;
      if (el.dataset.k === 'title') $('#ed-title').textContent = el.value || 'Untitled lesson';
      if (el.dataset.k === 'videoUrl') $('#linkinfo').innerHTML = linkInfo(el.value.trim());
      markDirty();
    }));
    ed.querySelectorAll('.qcard').forEach((card) => {
      const q = draft.quiz[Number(card.dataset.qi)];
      card.querySelectorAll('[data-q]').forEach((el) => el.addEventListener('input', () => { q[el.dataset.q] = el.value; markDirty(); }));
      card.querySelectorAll('[data-o]').forEach((el) => el.addEventListener('input', () => { q.options[Number(el.dataset.o)] = el.value; markDirty(); }));
      card.querySelectorAll('input[type=radio]').forEach((el) => el.addEventListener('change', () => {
        q.answer = Number(el.value);
        card.querySelectorAll('.optrow').forEach((r, i) => r.classList.toggle('is-right', i === q.answer));
        markDirty();
      }));
    });
    ed.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
      textMode = b.dataset.mode;
      ed.querySelectorAll('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.mode === textMode));
      $('#body-wrap').hidden = textMode === 'preview';
      const pv = $('#body-preview'); pv.hidden = textMode === 'write';
      if (textMode === 'preview') pv.innerHTML = renderText(draft.body);
    }));
    $('#save').addEventListener('click', save);
    $('#discard').addEventListener('click', () => { select(selected); toast('Changes discarded'); });
    const del = $('#delete');
    del.addEventListener('click', async () => {
      if (!del.classList.contains('armed')) {
        del.classList.add('armed'); del.textContent = 'Click again to delete for good';
        setTimeout(() => { if (del.isConnected) { del.classList.remove('armed'); del.textContent = 'Delete lesson'; } }, 4000);
        return;
      }
      try {
        await api.deleteLesson(selected);
        course.lessons = course.lessons.filter((l) => l.id !== selected);
        select(course.lessons[0]?.id); toast('Lesson deleted');
        if (!course.lessons.length) lessonsTab();
      } catch (e) { toast(e.message, true); }
    });
  }

  async function save() {
    const old = course.lessons.find((l) => l.id === selected);
    const sectionChanged = old && old.section !== draft.section;
    try {
      const savedLesson = await api.saveLesson(packed(draft));
      const i = course.lessons.findIndex((l) => l.id === selected);
      course.lessons[i] = savedLesson;
      if (sectionChanged) { // put it at the end of its new section
        course.lessons.splice(i, 1);
        const sec = inSection(savedLesson.section); const last = sec[sec.length - 1];
        course.lessons.splice(last ? course.lessons.indexOf(last) + 1 : course.lessons.length, 0, savedLesson);
        await api.saveOrder(course.lessons.map((l) => l.id));
      }
      const n = completeQs(savedLesson);
      select(savedLesson.id);
      toast(n < 5 ? `Saved. This lesson has ${n} of 5 questions ready.` : 'Lesson saved');
    } catch (e) { toast(e.message, true); }
  }

  // ---------- school ----------
  function schoolTab() {
    const s = course.school || {};
    const f = (k, label, ph = '', type = 'text') => `<label class="field"><span>${label}</span><input type="${type}" id="s-${k}" data-s="${k}" value="${esc(s[k])}" placeholder="${esc(ph)}"></label>`;
    $('#tab-body').innerHTML = `<form class="panel" id="school">
      <h2>School details</h2>
      <p class="muted" style="margin:0">These show in the header, footer and About page.</p>
      ${f('name', 'School name', 'Maridadi Nail Academy')}
      ${f('tagline', 'Tagline', 'Where every hand becomes a canvas.')}
      <div class="grid2">${f('email', 'Business email', 'hello@yourschool.co.ke', 'email')}${f('phone', 'Phone', '0712 345 678')}</div>
      <div class="grid2">${f('whatsapp', 'WhatsApp', '0712 345 678')}${f('instagram', 'Instagram', '@yourschool')}</div>
      ${f('location', 'Location', 'Nairobi, Kenya')}
      <label class="field"><span>About the school</span><textarea id="s-about" data-s="about" rows="6">${esc(s.about)}</textarea><small>Uses the same formatting as lesson text.</small></label>
      <div class="row"><button class="btn btn-primary" type="submit">Save school details</button></div>
    </form>`;
    $('#school').addEventListener('submit', async (e) => {
      e.preventDefault();
      const next = {};
      $('#school').querySelectorAll('[data-s]').forEach((el) => (next[el.dataset.s] = el.value.trim()));
      try { course.school = await api.saveSchool(next); brand(); toast('School details saved'); }
      catch (err) { toast(err.message, true); }
    });
  }

  // ---------- backup ----------
  function backupTab() {
    $('#tab-body').innerHTML = `<div class="panel">
      <h2>Backup</h2>
      <p style="margin:0">Download a copy of the whole course now and then: every lesson, link and question. You can load it back here any time, or move it to a new server.</p>
      <div class="row">
        <button class="btn btn-primary" type="button" id="dl">Download backup</button>
        <label class="btn btn-ghost" for="up">Load a backup file</label>
        <input type="file" id="up" accept="application/json,.json" hidden>
      </div>
      ${PREVIEW ? '<p class="muted" style="margin:0">Downloads do not work inside the preview. They work on the real site.</p>' : ''}
      <div class="group">
        <h3>Start over</h3>
        <p style="margin:0">Replace everything with the original starting course. Download a backup first if you want to keep your changes.</p>
        <div class="row"><button class="btn btn-danger" type="button" id="reset">Restore the starting course</button></div>
      </div>
    </div>`;
    $('#dl').addEventListener('click', async () => {
      const data = await api.adminCourse();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = `course-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a); a.click(); a.remove();
    });
    $('#up').addEventListener('change', async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        await api.importCourse(data);
        course = await api.adminCourse(); selected = null; select(course.lessons[0]?.id, true); brand();
        toast(`Backup loaded: ${course.lessons.length} lessons`);
      } catch (err) { toast(err instanceof SyntaxError ? 'That file is not a course backup.' : err.message, true); }
    });
    const reset = $('#reset');
    reset.addEventListener('click', async () => {
      if (!reset.classList.contains('armed')) { reset.classList.add('armed'); reset.textContent = 'Click again to replace everything'; return; }
      try { await api.reset(); course = await api.adminCourse(); selected = null; select(course.lessons[0]?.id, true); brand(); tab = 'lessons'; render(); toast('Starting course restored'); }
      catch (err) { toast(err.message, true); }
    });
  }

  // ---------- go ----------
  document.getElementById('logout').addEventListener('click', async (e) => { e.preventDefault(); await api.logout().catch(() => {}); course = null; selected = null; loginView(); });
  document.getElementById('preview-note').hidden = !PREVIEW;
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  brand();
  api.me().then((m) => (m.admin ? start() : loginView())).catch(loginView);
})();
