// Student site: home, course steps, lessons with a 5-question quiz, nail art, about.
(function () {
  const { esc, renderText, videoInfo, storage, api, MARK, brandHtml, PREVIEW } = window.MNA;
  const app = document.getElementById('app');
  let school = {}, lessons = [];

  const progress = () => storage.get('mna_progress', {});
  const setScore = (id, score) => {
    const p = progress();
    const prev = p[id] || {};
    p[id] = { best: Math.max(prev.best ?? 0, score), last: score, at: Date.now() };
    storage.set('mna_progress', p);
  };
  const bySection = (s) => lessons.filter((l) => l.section === s);
  const SECTION_NAME = { course: 'Course', art: 'Nail Art' };

  // ---------- shared bits ----------
  function scorePill(id) {
    const r = progress()[id];
    if (!r) return '';
    return `<span class="score-pill ${r.best === 5 ? 'full' : ''}">${r.best}/5</span>`;
  }
  function stepCard(l, i) {
    const done = progress()[l.id];
    return `<a class="step-card ${done ? 'done' : ''}" href="#lesson-${esc(l.id)}">
      <span class="num">${i + 1}</span>
      <span><h3>${esc(l.title)}</h3><p>${esc(l.summary)}</p>
      <span class="meta">${l.duration ? `<span>${esc(l.duration)}</span>` : ''}<span>5 questions</span>${scorePill(l.id)}</span></span>
    </a>`;
  }
  function progressStrip() {
    const p = progress();
    const done = lessons.filter((l) => p[l.id]).length;
    const points = lessons.reduce((a, l) => a + (p[l.id]?.best || 0), 0);
    const total = lessons.length * 5;
    const pct = lessons.length ? Math.round((done / lessons.length) * 100) : 0;
    const next = lessons.find((l) => !p[l.id]);
    return `<div class="progress-strip">
      <span><b>${done}</b> of <b>${lessons.length}</b> steps done</span>
      <span class="bar" aria-hidden="true"><i style="width:${pct}%"></i></span>
      <span>Quiz points <b>${points}/${total}</b></span>
      ${next ? `<a class="btn btn-primary btn-sm" href="#lesson-${esc(next.id)}">${done ? 'Continue' : 'Start'}: ${esc(next.title)}</a>` : '<span class="score-pill full">Course complete</span>'}
    </div>`;
  }

  // The hero illustration: a hand whose nails get painted one by one.
  function heroArt() {
    const fingers = [
      { x: 52, top: 150, h: 260, r: -8 }, { x: 122, top: 92, h: 300, r: -3 }, { x: 194, top: 66, h: 320, r: 0 },
      { x: 266, top: 96, h: 300, r: 3 }, { x: 312, top: 214, h: 186, r: 18 },
    ];
    const colors = ['#a3173f', '#c23a62', '#a3173f', '#c23a62', '#a3173f'];
    return `<svg viewBox="0 0 440 400" role="img" aria-label="A hand having its nails painted in cherry lacquer, one nail at a time">
      <defs>
        <linearGradient id="skin" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7a4a31"/><stop offset=".5" stop-color="#9a6243"/><stop offset="1" stop-color="#7a4a31"/></linearGradient>
        <linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
        ${fingers.map((f, i) => `<clipPath id="nc${i}"><rect x="${f.x + 10}" y="${f.top + 10}" width="38" height="58" rx="19"/></clipPath>`).join('')}
      </defs>
      <circle cx="230" cy="190" r="170" fill="var(--lacquer-soft)"/>
      ${fingers.map((f, i) => `<g transform="rotate(${f.r} ${f.x + 29} ${f.top + f.h})">
        <rect x="${f.x}" y="${f.top}" width="58" height="${f.h}" rx="29" fill="url(#skin)"/>
        <rect x="${f.x + 10}" y="${f.top + 10}" width="38" height="58" rx="19" fill="#e9b9a6"/>
        <g clip-path="url(#nc${i})">
          <rect class="polish n${i + 1}" x="${f.x + 8}" y="${f.top + 8}" width="42" height="62" fill="${colors[i]}"/>
          <rect class="shine" x="${f.x + 16}" y="${f.top + 22}" width="7" height="30" rx="4" fill="url(#gloss)" style="animation-delay:${i * .5}s"/>
        </g>
      </g>`).join('')}
      <path d="M40 400 C 60 330, 380 330, 400 400 Z" fill="#7a4a31"/>
      <g class="brush" aria-hidden="true">
        <rect x="372" y="20" width="14" height="96" rx="5" transform="rotate(32 379 68)" fill="var(--ink)"/>
        <path d="M352 110 l10 -8 l8 10 l-10 18 z" fill="var(--lacquer)"/>
      </g>
      <path class="sparkle" d="M70 70 l5 13 13 5 -13 5 -5 13 -5 -13 -13 -5 13 -5z" fill="var(--gold)"/>
      <path class="sparkle s2" d="M390 190 l4 10 10 4 -10 4 -4 10 -4 -10 -10 -4 10 -4z" fill="var(--gold)"/>
      <path class="sparkle s3" d="M150 30 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3z" fill="var(--lacquer)"/>
    </svg>`;
  }

  const DESIGNS = [
    ['d-french', '', 'Classic French', 'Smile line'],
    ['d-ombre', 'almond', 'Ombré', 'Sponge gradient'],
    ['d-marble', '', 'Marble', 'Blooming gel'],
    ['d-chrome', 'almond', 'Mirror chrome', 'Powder rub'],
    ['d-cateye', '', 'Cat-eye', 'Magnetic gel'],
    ['d-beads', 'square', 'Beadwork', 'Dotting tool'],
    ['d-leopard', 'almond', 'Leopard', 'Safari print'],
    ['d-sunset', '', 'Savannah sunset', 'Ombré + silhouette'],
    ['d-gems', 'almond', 'Gems & sparkle', '3D art'],
  ];
  const gallery = (n = DESIGNS.length) => `<div class="gallery">${DESIGNS.slice(0, n).map(([d, shape, name, how]) =>
    `<figure class="design"><div class="nail ${shape} ${d}" aria-hidden="true"></div><figcaption>${name}<small>${how}</small></figcaption></figure>`).join('')}</div>`;

  // ---------- views ----------
  function home() {
    const course = bySection('course'), art = bySection('art');
    const first = course[0] || lessons[0];
    app.innerHTML = `
      <section class="hero"><div class="wrap">
        <div>
          <div class="eyebrow">Online nail technician school · Kenya</div>
          <h1>Every hand<br>becomes a <em>canvas.</em></h1>
          <p class="lead">${esc(school.tagline && school.tagline !== 'Where every hand becomes a canvas.' ? school.tagline : 'Learn everything a professional nail tech needs to know: safety, anatomy, manicures, gel, acrylic, nail art and running your own business. Step by step, at your own pace, with a quiz at the end of every step.')}</p>
          <div class="hero-actions">
            ${first ? `<a class="btn btn-primary" href="#lesson-${esc(first.id)}">Start step 1</a>` : ''}
            <a class="btn btn-ghost" href="#art">Explore nail art</a>
          </div>
          <div class="hero-facts">
            <div><b>${course.length}</b><span>course steps</span></div>
            <div><b>${art.length}</b><span>nail art lessons</span></div>
            <div><b>${lessons.length * 5}</b><span>quiz questions</span></div>
          </div>
        </div>
        <div class="hero-art">${heroArt()}</div>
      </div></section>

      <section class="section"><div class="wrap">${progressStrip()}</div></section>

      <section class="section" id="course-map"><div class="wrap">
        <div class="section-head"><div><div class="eyebrow">The course</div><h2>Your path, step by step</h2>
          <p>Go in order. Each step ends with 5 questions, and your score out of 5 is saved on this device.</p></div></div>
        <div class="map">${course.map(stepCard).join('') || '<p class="muted">Lessons are coming soon.</p>'}</div>
      </div></section>

      <section class="section"><div class="wrap">
        <div class="section-head"><div><div class="eyebrow">Nail art studio</div><h2>Where your style comes alive</h2>
          <p>French, ombré, marble, chrome, cat-eye, beadwork and safari prints. Once your foundations are strong, this is your playground.</p></div>
          <a class="btn btn-ghost" href="#art">See all nail art</a></div>
        ${gallery(6)}
      </div></section>`;
  }

  function courseView() {
    const course = bySection('course');
    app.innerHTML = `<section class="section"><div class="wrap">
      <div class="section-head"><div><div class="eyebrow">The course</div><h2>All course steps</h2>
        <p>From your first day to running a business. Every step has a 5-question quiz.</p></div></div>
      <div style="margin-bottom:22px">${progressStrip()}</div>
      <div class="map">${course.map(stepCard).join('') || '<p class="muted">Lessons are coming soon.</p>'}</div>
    </div></section>`;
  }

  function artView() {
    const art = bySection('art');
    app.innerHTML = `<section class="section"><div class="wrap art-intro">
      <div class="section-head"><div><div class="eyebrow">Nail art studio</div><h2>Nail art</h2>
        <p>Designs that make clients stop scrolling. Each lesson teaches the technique, step by step, then checks your knowledge with 5 questions.</p></div></div>
      ${gallery()}
      <div class="map">${art.map(stepCard).join('') || '<p class="muted">Nail art lessons are coming soon.</p>'}</div>
    </div></section>`;
  }

  function aboutView() {
    const rows = [['Email', school.email], ['Phone', school.phone], ['WhatsApp', school.whatsapp], ['Instagram', school.instagram], ['Location', school.location]].filter((r) => r[1]);
    app.innerHTML = `<section class="section"><div class="wrap"><div class="about-card">
      <div class="eyebrow">About the school</div>
      <h2 style="font-size:2rem;margin:6px 0 14px">${esc(school.name)}</h2>
      <div class="prose" style="margin-top:0">${renderText(school.about)}</div>
      ${rows.length ? `<dl class="contact">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
    </div></div></section>`;
  }

  function rail(l) {
    const list = bySection(l.section);
    const p = progress();
    return `<div class="rail"><div class="wrap">
      <div class="rail-tabs">${['course', 'art'].filter((s) => bySection(s).length).map((s) =>
        `<a href="#lesson-${esc(bySection(s)[0].id)}" class="${s === l.section ? 'active' : ''}">${SECTION_NAME[s]}</a>`).join('')}</div>
      <nav class="steps" aria-label="${SECTION_NAME[l.section]} steps">${list.map((x, i) => {
        const r = p[x.id];
        return `<a class="chip ${x.id === l.id ? 'current' : ''} ${r ? 'done' : ''}" href="#lesson-${esc(x.id)}" ${x.id === l.id ? 'aria-current="step"' : ''}>
          <span class="dot">${r ? '✓' : i + 1}</span><span class="t">${esc(x.title)}</span>${r ? `<small>${r.best}/5</small>` : ''}</a>`;
      }).join('')}</nav>
    </div></div>`;
  }

  function media(l) {
    const v = videoInfo(l.videoUrl);
    if (!v) return '';
    if (v.embed && !PREVIEW) return `<div class="video"><iframe src="${esc(v.embed)}" title="${esc(l.title)} video" loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe></div>`;
    return `<a class="linkcard" href="${esc(v.href)}" target="_blank" rel="noopener noreferrer">
      <span class="ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg></span>
      <div><b>${esc(l.linkLabel || (v.kind === 'link' ? 'Open the lesson material' : 'Watch the lesson video'))}</b><small>${esc(v.host)} · opens in a new tab</small></div></a>`;
  }

  function lessonView(id) {
    const l = lessons.find((x) => x.id === id);
    if (!l) { app.innerHTML = '<div class="empty"><h2>That lesson is not here</h2><p><a href="#home">Back to the course</a></p></div>'; return; }
    const list = bySection(l.section);
    const i = list.indexOf(l);
    const prev = list[i - 1], next = list[i + 1];
    const quiz = (l.quiz || []).filter((q) => q.q && q.options?.filter(Boolean).length >= 2);
    app.innerHTML = `${rail(l)}
      <article class="lesson"><div class="wrap"><div class="lesson-col">
        <header class="lesson-head">
          <div class="eyebrow">${SECTION_NAME[l.section]} · Step ${i + 1} of ${list.length}</div>
          <h1>${esc(l.title)}</h1>
          ${l.summary ? `<p class="summary">${esc(l.summary)}</p>` : ''}
          <div class="lesson-meta">${l.duration ? `<span>${esc(l.duration)} read</span>` : ''}${quiz.length ? `<span>${quiz.length}-question quiz at the end</span>` : ''}</div>
        </header>
        ${media(l)}
        <div class="prose">${renderText(l.body)}</div>
        ${quiz.length ? quizHtml(quiz) : ''}
        <nav class="pager">
          ${prev ? `<a href="#lesson-${esc(prev.id)}"><small>← Previous step</small>${esc(prev.title)}</a>` : '<span></span>'}
          ${next ? `<a class="next" href="#lesson-${esc(next.id)}"><small>Next step →</small>${esc(next.title)}</a>`
                 : l.section === 'course' && bySection('art')[0] ? `<a class="next" href="#lesson-${esc(bySection('art')[0].id)}"><small>Course done. Now →</small>Nail Art</a>` : '<span></span>'}
        </nav>
      </div></div></article>`;
    if (quiz.length) wireQuiz(l, quiz, next);
    const cur = app.querySelector('.chip.current');
    if (cur) cur.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  function quizHtml(quiz) {
    return `<section class="quiz" aria-labelledby="quiz-title">
      <div class="quiz-head"><h2 id="quiz-title">Check your knowledge</h2><span class="qcount" id="qcount">0 of ${quiz.length} answered</span></div>
      <p class="muted" style="margin:0">Pick one answer for each question, then check your score out of ${quiz.length}.</p>
      <form id="quiz-form">
        ${quiz.map((q, qi) => `<fieldset class="question" data-q="${qi}">
          <legend><span class="qn">${qi + 1}.</span><span>${esc(q.q)}</span></legend>
          <div class="opts">${q.options.map((o, oi) => o ? `<label class="opt" data-o="${oi}"><input type="radio" id="q${qi}o${oi}" name="q${qi}" value="${oi}"><span>${esc(o)}</span></label>` : '').join('')}</div>
          <div class="explain" hidden></div>
        </fieldset>`).join('')}
        <div id="result"></div>
        <div class="quiz-actions">
          <button class="btn btn-primary" type="submit" id="check" disabled>Check my answers</button>
          <button class="btn btn-ghost" type="button" id="retry" hidden>Try again</button>
          <a class="btn btn-ghost" id="go-next" hidden></a>
        </div>
      </form>
    </section>`;
  }

  function wireQuiz(l, quiz, next) {
    const form = document.getElementById('quiz-form');
    const check = document.getElementById('check');
    const count = document.getElementById('qcount');
    const answered = () => quiz.filter((_, i) => form.querySelector(`input[name="q${i}"]:checked`)).length;
    form.addEventListener('change', () => {
      const n = answered();
      count.textContent = `${n} of ${quiz.length} answered`;
      check.disabled = n < quiz.length;
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (answered() < quiz.length) return;
      let score = 0;
      quiz.forEach((q, qi) => {
        const fs = form.querySelector(`[data-q="${qi}"]`);
        const picked = Number(form.querySelector(`input[name="q${qi}"]:checked`).value);
        const ok = picked === q.answer;
        if (ok) score++;
        fs.classList.add('answered');
        fs.querySelectorAll('input').forEach((inp) => (inp.disabled = true));
        fs.querySelector(`[data-o="${q.answer}"]`)?.classList.add('correct');
        if (!ok) fs.querySelector(`[data-o="${picked}"]`)?.classList.add('wrong');
        const ex = fs.querySelector('.explain');
        ex.hidden = false;
        ex.classList.toggle('no', !ok);
        ex.innerHTML = `<b>${ok ? 'Correct.' : 'Not quite.'}</b> ${esc(q.explain || `The right answer is: ${q.options[q.answer]}`)}`;
      });
      setScore(l.id, score);
      showResult(score, quiz.length);
      check.hidden = true;
      document.getElementById('retry').hidden = false;
      const go = document.getElementById('go-next');
      if (next) { go.hidden = false; go.href = '#lesson-' + next.id; go.textContent = 'Next step: ' + next.title; go.className = 'btn btn-primary'; }
      // refresh the step rail so this step shows its tick and score
      const chip = document.querySelector('.chip.current');
      if (chip) { const best = progress()[l.id].best; chip.classList.add('done'); chip.querySelector('.dot').textContent = '✓'; chip.querySelector('small')?.remove(); chip.insertAdjacentHTML('beforeend', `<small>${best}/5</small>`); }
      if (score === quiz.length) confetti();
    });
    document.getElementById('retry').addEventListener('click', () => {
      lessonView(l.id);
      document.getElementById('quiz-title').scrollIntoView({ block: 'start' });
    });
  }

  function showResult(score, total) {
    const C = 2 * Math.PI * 46;
    const msg = score === total ? ['Perfect score!', 'You really know this step. Your clients are in good hands.']
      : score >= total - 1 ? ['So close!', 'Look at the one you missed below, then carry on.']
      : score >= Math.ceil(total / 2) ? ['Good effort', 'Read the explanations below, review the lesson, and try again for a full score.']
      : ['Keep going', 'Go back over the lesson, then try again. Every pro started here.'];
    const box = document.getElementById('result');
    box.innerHTML = `<div class="result" role="status">
      <div class="ring ${score === total ? 'full' : ''}"><svg viewBox="0 0 112 112" aria-hidden="true"><circle class="track" cx="56" cy="56" r="46"/><circle class="val" cx="56" cy="56" r="46" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg>
        <span class="lbl"><span>${score}<small>/${total}</small></span></span></div>
      <div><h3>${msg[0]}</h3><p>You scored <b>${score} out of ${total}</b>. ${msg[1]}</p></div></div>`;
    requestAnimationFrame(() => requestAnimationFrame(() => { box.querySelector('.val').style.strokeDashoffset = C * (1 - score / total); }));
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function confetti() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const layer = document.createElement('div');
    layer.className = 'confetti';
    const colors = ['#a3173f', '#e0577c', '#a77d32', '#f6c9d4', '#d8b26a'];
    for (let i = 0; i < 70; i++) {
      const p = document.createElement('i');
      p.style.left = Math.random() * 100 + 'vw';
      p.style.background = colors[i % colors.length];
      p.style.animationDuration = 1.8 + Math.random() * 1.8 + 's';
      p.style.animationDelay = Math.random() * .4 + 's';
      layer.appendChild(p);
    }
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 4200);
  }

  // ---------- router ----------
  function route() {
    const h = location.hash.replace(/^#\/?/, '') || 'home';
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active',
      a.dataset.nav === h || (h.startsWith('lesson-') && a.dataset.nav === (lessons.find((l) => 'lesson-' + l.id === h)?.section || ''))));
    if (h.startsWith('lesson-')) lessonView(h.slice(7));
    else if (h === 'course') courseView();
    else if (h === 'art') artView();
    else if (h === 'about') aboutView();
    else home();
    window.scrollTo(0, 0);
  }

  function chrome() {
    document.getElementById('brand').innerHTML = MARK + `<span class="brand-name">${brandHtml(school.name)}</span>`;
    document.title = school.name;
    document.getElementById('footer').innerHTML = `<span>© ${new Date().getFullYear()} ${esc(school.name)} · ${esc(school.location || 'Kenya')}</span>
      <span>${school.email ? esc(school.email) + ' · ' : ''}<a href="${PREVIEW ? 'admin.html' : '/admin'}">Admin</a></span>`;
  }

  api.course().then((c) => {
    school = c.school || {};
    lessons = c.lessons || [];
    chrome();
    route();
    window.addEventListener('hashchange', route);
  }).catch((e) => {
    app.innerHTML = `<div class="empty"><h2>We could not load the course</h2><p>${esc(e.message)}</p></div>`;
  });
})();
