import { configured, signIn, signOutUser, watchUser, sendLink, finishLink } from './firebase.js';
import {
  isMember, listRecipes, getRecipe, cookedHistory, getHistory, setRating, addNote, deleteNote, deleteRecipe,
} from './store.js';
import { star, starsShow, ICON, toast } from './ui.js';
import { isWantToTry } from './planner.js';
import { showPlan } from './plan-view.js';
import { showGrocery } from './grocery-view.js';
import { showAdd, showPhotos } from './add-view.js';
import {
  esc, ingredientHTML, ingredientPlain, stepHTML, stepPlain, stepIngredientIds, minutes, niceDate,
} from './format.js';

const app = document.getElementById('app');
const cookEl = document.getElementById('cook');
// ---------- small helpers ----------

function totalTime(r) { return minutes((r.prepMin || 0) + (r.cookMin || 0)); }

// ---------- routing ----------

function setNav(page) {
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === page));
}

let signedIn = false;

async function route() {
  if (!signedIn) return;
  const [page, id, extra] = location.hash.replace(/^#\/?/, '').split('/');
  closeCook();
  window.scrollTo(0, 0);
  if (page === 'recipe' && id) { setNav('recipes'); return showRecipe(decodeURIComponent(id), Number(extra) || null); }
  if (page === 'add') { setNav('recipes'); return showAdd(app); }
  if (page === 'photos' && id) { setNav('recipes'); return showPhotos(app, decodeURIComponent(id)); }
  if (page === 'recipes') { setNav('recipes'); return showLibrary(); }
  if (page === 'grocery') { setNav('grocery'); return showGrocery(app, id); }
  // The plan is the home page.
  setNav('plan');
  return showPlan(app, page === 'plan' ? id : undefined);
}

window.addEventListener('hashchange', route);

window.addEventListener('unhandledrejection', e => {
  console.error(e.reason);
  toast('Something went wrong. Check your connection and try again.');
});

// ---------- sign-in ----------

const footer = document.getElementById('foot');

function showSplash(message = '') {
  signedIn = false;
  document.body.classList.add('signed-out');
  footer.hidden = true;
  app.innerHTML = `
    <section class="splash">
      <p class="splash-kicker">The Staub family</p>
      <h1>Meals</h1>
      <p class="sub">Our favorite dinner recipes, monthly plan and grocery list.</p>
      ${message ? `<p class="splash-msg">${message}</p>` : ''}
      ${configured ? `
        <button class="btn primary big" id="signInBtn" type="button">Sign in with Google</button>
        <div class="or"><span>or</span></div>
        <form id="linkForm" class="link-form">
          <label for="linkEmail">Get a sign-in link by email</label>
          <div class="link-row">
            <input id="linkEmail" type="email" required autocomplete="email" placeholder="you@gmail.com">
            <button class="btn" type="submit">Email me a link</button>
          </div>
        </form>` : '<p class="splash-msg">Sign-in isn\'t set up yet.</p>'}
    </section>`;
  app.querySelector('#signInBtn')?.addEventListener('click', async () => {
    try {
      await signIn();
    } catch (err) {
      if (err.code !== 'auth/popup-closed-by-user' && err.code !== 'auth/cancelled-popup-request') {
        console.error(err);
        toast('Google sign-in didn\'t work here. Try the email link instead.');
      }
    }
  });
  app.querySelector('#linkForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const email = app.querySelector('#linkEmail').value.trim().toLowerCase();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      await sendLink(email);
      e.target.outerHTML = `<p class="splash-msg">Check <strong>${esc(email)}</strong> for an email with a sign-in link. Open the link on this same device. If it isn't there in a minute, check spam.</p>`;
    } catch (err) {
      console.error(err);
      btn.disabled = false;
      toast('Couldn\'t send the email. Check the address and try again.');
    }
  });
}

if (!configured) {
  showSplash();
} else {
  finishLink().catch(err => {
    console.error(err);
    showSplash('That sign-in link didn\'t work. It may have expired or already been used. Ask for a new one below.');
  });
  watchUser(async user => {
    if (!user) return showSplash();
    if (!(await isMember(user.email))) {
      await signOutUser();
      return showSplash(`${esc(user.email)} isn't on this site's list. Sign in with a different Google account.`);
    }
    signedIn = true;
    document.body.classList.remove('signed-out');
    footer.hidden = false;
    footer.querySelector('.who').textContent = `Signed in as ${user.displayName || user.email}`;
    route();
  });
  footer.querySelector('button').addEventListener('click', () => signOutUser());
}

// ---------- recipe library ----------

// Columns of the recipe list. dir = which way a first tap sorts. Blank values always go last.
const COLS = {
  title: { label: 'Recipe', dir: 1, key: r => r.title.toLowerCase() },
  protein: { label: 'Protein', dir: 1, key: r => (r.protein || '').toLowerCase() || null },
  rating: { label: 'Rating', dir: -1, key: r => r.rating || null },
  time: { label: 'Time', dir: 1, key: r => (r.prepMin || 0) + (r.cookMin || 0) || null },
  made: { label: 'Made', dir: -1, key: (r, h) => h.count || null },
  last: { label: 'Last made', dir: -1, key: (r, h) => h.last },
};
const LIB_KEY = 'meals.library';

function shortDate(ymd) {
  if (!ymd) return '';
  const d = new Date(ymd + 'T12:00:00');
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

async function showLibrary() {
  const [recipes, history] = await Promise.all([listRecipes(), getHistory()]);
  const histories = Object.fromEntries(recipes.map(r => [r.id, history[r.id] ?? { count: 0, last: null }]));
  const proteins = [...new Set(recipes.map(r => r.protein).filter(Boolean))].sort();

  // Sort and protein filter are remembered on this device.
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LIB_KEY)) || {}; } catch { /* storage blocked */ }
  let sortBy = COLS[saved.sortBy] ? saved.sortBy : 'title';
  let dir = saved.dir === -1 || saved.dir === 1 ? saved.dir : COLS[sortBy].dir;
  let protein = proteins.includes(saved.protein) ? saved.protein : '';
  let needle = '';
  const remember = () => { try { localStorage.setItem(LIB_KEY, JSON.stringify({ sortBy, dir, protein })); } catch { /* storage blocked */ } };

  app.innerHTML = `
    <section class="page">
      <div class="page-head">
        <div>
          <h1>Our recipes</h1>
          <p class="sub" id="libCount"></p>
        </div>
        <a class="btn" href="#/add">Add recipes</a>
      </div>
      ${recipes.length ? `
        <label class="search">${ICON.search}<input id="q" type="search" placeholder="Search by name, protein or ingredient" autocomplete="off"></label>
        <div class="lib-tools">
          <div class="protein-filter" role="group" aria-label="Show protein">
            ${['', ...proteins].map(p => `<button type="button" class="pf" data-protein="${esc(p)}">${p ? esc(p) : 'All'}</button>`).join('')}
          </div>
          <label class="sort-pick">Sort by
            <select id="sortPick">${Object.entries(COLS).map(([k, c]) => `<option value="${k}">${c.label}</option>`).join('')}</select>
            <button type="button" class="step-btn dir-btn" id="dirBtn"></button>
          </label>
        </div>
        <table class="rtable">
          <thead><tr>${Object.entries(COLS).map(([k, c]) => `
            <th class="c-${k}" scope="col"><button type="button" data-sort="${k}">${c.label}<span class="sort-arrow" aria-hidden="true"></span></button></th>`).join('')}
          </tr></thead>
          <tbody id="rows"></tbody>
        </table>` : `
        <div class="empty-box">
          <h2>No recipes yet</h2>
          <p>Send Claude a recipe link or a Pinterest board, then add the recipes file it gives you.</p>
          <a class="btn primary" href="#/add">Add recipes</a>
        </div>`}
    </section>`;

  if (!recipes.length) {
    app.querySelector('#libCount').textContent = '0 recipes';
    return;
  }
  const rows = app.querySelector('#rows');

  function draw() {
    const q = needle.trim().toLowerCase();
    const shown = recipes.filter(r => (!protein || r.protein === protein)
      && (!q || [r.title, r.protein, ...r.tags, ...r.ingredients.map(i => i.item)].join(' ').toLowerCase().includes(q)));
    const key = COLS[sortBy].key;
    const val = r => key(r, histories[r.id]);
    shown.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      if (x == null || y == null) {
        if (x != null) return -1;
        if (y != null) return 1;
      } else if (x !== y) {
        return (x < y ? -1 : 1) * dir;
      }
      return a.title.localeCompare(b.title);
    });

    app.querySelector('#libCount').textContent = shown.length === recipes.length
      ? `${recipes.length} recipe${recipes.length === 1 ? '' : 's'}`
      : `${shown.length} of ${recipes.length} recipes`;
    app.querySelectorAll('[data-protein]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.protein === protein)));
    app.querySelectorAll('th').forEach(th => {
      const k = th.querySelector('[data-sort]').dataset.sort;
      th.setAttribute('aria-sort', k === sortBy ? (dir === 1 ? 'ascending' : 'descending') : 'none');
      th.querySelector('.sort-arrow').innerHTML = k === sortBy
        ? `<svg class="icon" viewBox="0 0 24 24"><path d="${dir === 1 ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'}"/></svg>` : '';
    });
    app.querySelector('#sortPick').value = sortBy;
    const dirBtn = app.querySelector('#dirBtn');
    dirBtn.innerHTML = `<svg class="icon" viewBox="0 0 24 24"><path d="${dir === 1 ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'}"/></svg>`;
    dirBtn.setAttribute('aria-label', dir === 1 ? 'Sorted low to high. Tap to flip.' : 'Sorted high to low. Tap to flip.');

    rows.innerHTML = shown.length ? shown.map(r => {
      const h = histories[r.id];
      const time = totalTime(r);
      const sub = [r.protein, time, h.count ? `Made ${h.count}×` : ''].filter(Boolean).map(esc).join(' · ');
      return `
        <tr data-id="${esc(r.id)}">
          <td class="c-title">
            <a href="#/recipe/${encodeURIComponent(r.id)}">${esc(r.title)}</a>
            ${isWantToTry(r, history) ? '<span class="chip try">Want to try</span>' : ''}
            <span class="r-sub">${sub}</span>
          </td>
          <td class="c-protein">${esc(r.protein || '')}</td>
          <td class="c-rating">${r.rating ? starsShow(r.rating) : '<span class="muted">Not rated</span>'}</td>
          <td class="c-time">${time || '<span class="muted">–</span>'}</td>
          <td class="c-made">${h.count ? `${h.count}×` : '<span class="muted">–</span>'}</td>
          <td class="c-last">${h.last ? shortDate(h.last) : '<span class="muted">Never</span>'}</td>
        </tr>`;
    }).join('') : `<tr><td colspan="6" class="empty">No recipes match${protein ? ` in ${esc(protein)}` : ''}${q ? ' that search' : ''}.</td></tr>`;
  }

  function sortOn(k, flip) {
    if (k === sortBy && flip) dir = -dir;
    else if (k !== sortBy) { sortBy = k; dir = COLS[k].dir; }
    remember();
    draw();
  }

  app.querySelector('thead').addEventListener('click', e => {
    const b = e.target.closest('[data-sort]');
    if (b) sortOn(b.dataset.sort, true);
  });
  app.querySelector('#sortPick').addEventListener('change', e => sortOn(e.target.value, false));
  app.querySelector('#dirBtn').addEventListener('click', () => sortOn(sortBy, true));
  app.querySelector('.protein-filter').addEventListener('click', e => {
    const b = e.target.closest('[data-protein]');
    if (!b) return;
    protein = b.dataset.protein;
    remember();
    draw();
  });
  // The whole row opens the recipe, not just the name.
  rows.addEventListener('click', e => {
    const tr = e.target.closest('tr[data-id]');
    if (tr && !e.target.closest('a')) location.hash = '#/recipe/' + encodeURIComponent(tr.dataset.id);
  });
  app.querySelector('#q').addEventListener('input', e => { needle = e.target.value; draw(); });
  draw();
}

// ---------- single recipe ----------

async function showRecipe(id, plannedServings) {
  const rec = await getRecipe(id);
  if (!rec) {
    app.innerHTML = `<section class="page"><h1>Recipe not found</h1><p><a href="#/recipes">Back to all recipes</a></p></section>`;
    return;
  }
  // Some recipes have more than one way to cook them (e.g. Stovetop / Slow cooker).
  // Each method brings its own steps and times; the last one picked is remembered.
  const methods = rec.methods?.length > 1 ? rec.methods : null;
  const methodKey = `meals.method.${id}`;
  let mi = 0;
  if (methods) {
    try { mi = Math.max(0, methods.findIndex(m => m.name === localStorage.getItem(methodKey))); } catch { /* storage blocked */ }
  }
  const pick = k => (methods ? { ...rec, ...methods[k] } : rec);
  let r = pick(mi);

  const history = await cookedHistory(id);
  const byId = Object.fromEntries(r.ingredients.map(i => [i.id, i]));
  let servings = plannedServings || r.servings;
  const scale = () => servings / r.servings;
  const n = r.nutrition;
  function timesHTML() {
    return `
          ${r.prepMin ? `<div><dt>Prep</dt><dd>${minutes(r.prepMin)}</dd></div>` : ''}
          ${r.cookMin ? `<div><dt>Cook</dt><dd>${esc(r.cookNote || minutes(r.cookMin))}</dd></div>` : ''}
          <div><dt>Total</dt><dd>${totalTime(r)}</dd></div>
          <div class="print-only"><dt>Serves</dt><dd class="serves-print">${servings}</dd></div>`;
  }

  app.innerHTML = `
    <article class="recipe">
      <a class="back no-print" href="#/recipes">${ICON.back}All recipes</a>

      <header class="recipe-head">
        <div class="chips">
          <span class="chip protein">${esc(r.protein)}</span>
          ${r.tags.map(t => `<span class="chip">${esc(t)}</span>`).join('')}
        </div>
        <h1>${esc(r.title)}</h1>
        <p class="lede">${esc(r.description)}</p>
        <dl class="times" id="times">${timesHTML()}</dl>
        <div class="rate-row no-print">
          <div class="rate" role="group" aria-label="Rate this recipe">
            ${[1, 2, 3, 4, 5].map(i => `<button type="button" data-star="${i}" aria-label="Rate ${i} star${i > 1 ? 's' : ''}">${star(i <= r.rating)}</button>`).join('')}
          </div>
          <span class="history">${history.count
            ? `Made ${history.count} time${history.count > 1 ? 's' : ''} · last ${niceDate(history.last)}`
            : r.rating ? 'Not on the calendar yet' : 'Not made yet · on your Want to try list'}</span>
        </div>
        <div class="actions no-print">
          <button class="btn primary" id="cookBtn" type="button">Start cooking</button>
          <button class="btn" id="shareBtn" type="button">Share by text</button>
          <button class="btn" id="printBtn" type="button">Print</button>
        </div>
      </header>

      <div class="recipe-body">
        <aside class="ingredients">
          <div class="ing-head">
            <h2>Ingredients</h2>
            <div class="servings no-print" role="group" aria-label="Servings">
              <button type="button" class="step-btn" data-serv="-1" aria-label="Fewer servings">&minus;</button>
              <span><strong id="servCount">${servings}</strong> servings</span>
              <button type="button" class="step-btn" data-serv="1" aria-label="More servings">+</button>
            </div>
          </div>
          <ul class="ing-list" id="ingList"></ul>
        </aside>

        <section class="method">
          <div class="method-head">
            <h2>Steps</h2>
            ${methods ? `<div class="method-switch no-print" role="group" aria-label="Cooking method">
              ${methods.map((m, k) => `<button type="button" data-method="${k}" aria-pressed="${k === mi}">${esc(m.name)}</button>`).join('')}
            </div>` : ''}
          </div>
          ${methods ? `<p class="print-only method-print">${esc(r.name)}</p>` : ''}
          <ol class="steps" id="stepList"></ol>
          ${r.tips?.length ? `
            <div class="tips">
              <h3>Tips</h3>
              <ul>${r.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
            </div>` : ''}
        </section>
      </div>

      ${n ? `
        <section class="nutrition">
          <h2>Nutrition <span class="per">per serving</span></h2>
          <dl class="nut-grid">
            ${[['Calories', n.calories, ''], ['Protein', n.protein, 'g'], ['Carbs', n.carbs, 'g'], ['Fat', n.fat, 'g'],
              ['Fiber', n.fiber, 'g'], ['Sugar', n.sugar, 'g'], ['Sodium', n.sodium, 'mg']]
              .filter(([, v]) => v != null)
              .map(([k, v, u]) => `<div><dt>${k}</dt><dd>${v}${u}</dd></div>`).join('')}
          </dl>
          <p class="fine">Nutrition comes from the original recipe and doesn't change with servings.</p>
        </section>` : ''}

      <section class="notes no-print">
        <h2>Our notes</h2>
        <form id="noteForm" class="note-form">
          <label class="sr-only" for="noteText">Add a note</label>
          <textarea id="noteText" rows="2" placeholder="How did it go? What would you change next time?"></textarea>
          <button class="btn primary" type="submit">Add note</button>
        </form>
        <ul class="note-list" id="noteList"></ul>
      </section>

      <p class="source">${r.source?.url
        ? `Adapted from <a href="${esc(r.source.url)}" target="_blank" rel="noopener">${esc(r.source.name)}</a>`
        : esc(r.source?.name || '')}</p>
      <p class="no-print"><button type="button" class="link-btn" id="deleteRecipe">Delete this recipe</button></p>
    </article>`;

  app.querySelector('#deleteRecipe').addEventListener('click', async () => {
    if (!confirm(`Delete "${r.title}" and its notes? This can't be undone.`)) return;
    await deleteRecipe(id);
    toast('Recipe deleted');
    location.hash = '#/recipes';
  });

  const ingList = app.querySelector('#ingList');
  const stepList = app.querySelector('#stepList');
  const checked = new Set();
  const doneSteps = new Set();

  function drawScaled() {
    ingList.innerHTML = r.ingredients.map(i => `
      <li class="${checked.has(i.id) ? 'got' : ''}">
        <label><input type="checkbox" data-ing="${i.id}" ${checked.has(i.id) ? 'checked' : ''}><span>${ingredientHTML(i, scale())}</span></label>
      </li>`).join('');
    stepList.innerHTML = r.steps.map((s, idx) => `
      <li class="${doneSteps.has(idx) ? 'done' : ''}" data-step="${idx}">
        <span class="num">${idx + 1}</span><p>${stepHTML(s, byId, scale())}</p>
      </li>`).join('');
    app.querySelector('#servCount').textContent = servings;
    app.querySelector('.serves-print').textContent = servings;
  }
  drawScaled();

  ingList.addEventListener('change', e => {
    const id = e.target.dataset.ing;
    if (!id) return;
    e.target.checked ? checked.add(id) : checked.delete(id);
    e.target.closest('li').classList.toggle('got', e.target.checked);
  });
  stepList.addEventListener('click', e => {
    const li = e.target.closest('li[data-step]');
    if (!li) return;
    const idx = Number(li.dataset.step);
    doneSteps.has(idx) ? doneSteps.delete(idx) : doneSteps.add(idx);
    li.classList.toggle('done');
  });
  app.querySelectorAll('[data-method]').forEach(b => b.addEventListener('click', () => {
    mi = Number(b.dataset.method);
    r = pick(mi);
    try { localStorage.setItem(methodKey, r.name); } catch { /* storage blocked */ }
    app.querySelectorAll('[data-method]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    app.querySelector('#times').innerHTML = timesHTML();
    app.querySelector('.method-print').textContent = r.name;
    doneSteps.clear();
    drawScaled();
  }));
  app.querySelectorAll('[data-serv]').forEach(b => b.addEventListener('click', () => {
    servings = Math.min(24, Math.max(1, servings + Number(b.dataset.serv)));
    drawScaled();
  }));

  // rating: tap a star to set it, tap the same star again to clear
  let rating = r.rating;
  const rateBtns = app.querySelectorAll('[data-star]');
  const drawRate = () => rateBtns.forEach(b => b.querySelector('.star').classList.toggle('on', Number(b.dataset.star) <= rating));
  rateBtns.forEach(b => b.addEventListener('click', async () => {
    const v = Number(b.dataset.star);
    rating = rating === v ? 0 : v;
    drawRate();
    await setRating(id, rating);
    toast(rating ? `Rated ${rating} star${rating > 1 ? 's' : ''}` : 'Rating cleared');
  }));

  // notes
  let notes = r.notes;
  const noteList = app.querySelector('#noteList');
  const drawNotes = () => {
    noteList.innerHTML = notes.length ? notes.map(nt => `
      <li>
        <div class="note-top"><time>${niceDate(nt.date)}${nt.author ? ` · ${esc(nt.author)}` : ''}</time>
          <button type="button" class="link-btn" data-del="${esc(nt.id)}">Delete</button></div>
        <p>${esc(nt.text)}</p>
      </li>`).join('') : '<li class="empty">No notes yet.</li>';
  };
  drawNotes();
  app.querySelector('#noteForm').addEventListener('submit', async e => {
    e.preventDefault();
    const box = app.querySelector('#noteText');
    const text = box.value.trim();
    if (!text) return;
    notes = [await addNote(id, text), ...notes];
    box.value = '';
    drawNotes();
  });
  noteList.addEventListener('click', async e => {
    const del = e.target.dataset.del;
    if (!del || !confirm('Delete this note?')) return;
    await deleteNote(id, del);
    notes = notes.filter(x => x.id !== del);
    drawNotes();
  });

  app.querySelector('#printBtn').addEventListener('click', () => window.print());
  app.querySelector('#shareBtn').addEventListener('click', () => shareRecipe(r, byId, scale(), servings));
  app.querySelector('#cookBtn').addEventListener('click', () => openCook(r, byId, scale()));
}

// The site is behind sign-in, so sharing sends the recipe itself, not a link.
async function shareRecipe(r, byId, scale, servings) {
  const text = [
    r.title,
    `Serves ${servings} · ${totalTime(r)}`,
    '',
    'INGREDIENTS',
    ...r.ingredients.map(i => `- ${ingredientPlain(i, scale)}`),
    '',
    r.methods?.length > 1 && r.name ? `STEPS (${r.name})` : 'STEPS',
    ...r.steps.map((s, i) => `${i + 1}. ${stepPlain(s, byId, scale)}`),
    ...(r.source?.url ? ['', `Adapted from ${r.source.name}: ${r.source.url}`] : []),
  ].join('\n');

  if (navigator.share) {
    try { await navigator.share({ title: r.title, text }); return; } catch (err) { if (err.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('Recipe copied. Paste it into a text.');
  } catch {
    toast('Could not copy the recipe on this device.');
  }
}

// ---------- cook mode ----------

let wakeLock = null;
let cookKeys = null;

async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* not supported or denied */ }
}
document.addEventListener('visibilitychange', () => {
  if (!cookEl.hidden && document.visibilityState === 'visible') keepAwake();
});

function openCook(r, byId, scale) {
  let i = 0;
  const last = r.steps.length - 1;
  const draw = () => {
    const ings = stepIngredientIds(r.steps[i]).map(id => byId[id]).filter(Boolean);
    cookEl.innerHTML = `
      <div class="cook-top">
        <span class="cook-title">${esc(r.title)}</span>
        <button type="button" class="btn" data-cook="close">Done</button>
      </div>
      <div class="cook-bar"><span style="width:${((i + 1) / r.steps.length) * 100}%"></span></div>
      <div class="cook-body">
        <p class="cook-count">Step ${i + 1} of ${r.steps.length}</p>
        <p class="cook-step">${stepHTML(r.steps[i], byId, scale)}</p>
        ${ings.length ? `<div class="cook-ings"><h3>For this step</h3><ul>${ings.map(x => `<li>${ingredientHTML(x, scale)}</li>`).join('')}</ul></div>` : ''}
      </div>
      <div class="cook-nav">
        <button type="button" class="btn big" data-cook="prev" ${i === 0 ? 'disabled' : ''}>Back</button>
        <button type="button" class="btn big primary" data-cook="${i === last ? 'close' : 'next'}">${i === last ? 'Finish' : 'Next step'}</button>
      </div>`;
  };
  cookEl.onclick = e => {
    const a = e.target.closest('[data-cook]')?.dataset.cook;
    if (a === 'next' && i < last) { i++; draw(); }
    if (a === 'prev' && i > 0) { i--; draw(); }
    if (a === 'close') closeCook();
  };
  cookKeys = e => {
    if (e.key === 'ArrowRight' && i < last) { i++; draw(); }
    if (e.key === 'ArrowLeft' && i > 0) { i--; draw(); }
    if (e.key === 'Escape') closeCook();
  };
  document.addEventListener('keydown', cookKeys);
  draw();
  cookEl.hidden = false;
  document.body.classList.add('cooking');
  keepAwake();
}

function closeCook() {
  if (cookEl.hidden) return;
  cookEl.hidden = true;
  document.body.classList.remove('cooking');
  if (cookKeys) document.removeEventListener('keydown', cookKeys);
  wakeLock?.release?.();
  wakeLock = null;
}

// ---------- placeholders ----------

function showSoon(title, text) {
  app.innerHTML = `
    <section class="page soon">
      <h1>${esc(title)}</h1>
      <p class="sub">${esc(text)}</p>
      <p class="pill">Coming next</p>
    </section>`;
}
