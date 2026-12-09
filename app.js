import {SUBJECTS, dateMatches, dateStamp, editRole, id, isoId, matchesEntry, monday, monthGrid, moveMonth, normalizeEntry,
  shift, today, validDay} from './model.js';
import {DEMO_BOARD, DemoRepository, SharedRepository, deployment, explain, legacyRead, store} from './data.js';
import {Editor, draftKey} from './editor.js';
import {Panels, inviteToken} from './panels.js';
import {VIEWS, button, esc, filters, heading, icon, nav, results, routeLink, scopeMatches} from './views.js';

const $ = (name) => document.getElementById(name);
const emptyFilter = () => ({q:'',subject:'',kind:'',certainty:'',from:'',to:'',hideDone:false,scope:'all'});
const defaults = {theme:legacyRead('hw-theme','system'), compact:false, alarm:0, notify:false, recent:[], favorites:[]};
const config = deployment();
const shared = config ? new SharedRepository(config) : null;
const demo = new DemoRepository();
const memories = new Map();
const snapshots = new Map();
const htmlCache = new WeakMap();
const state = {
  prefs:{...defaults}, board:null, boards:[], repo:null, user:'', route:{view:'home'}, filter:emptyFilter(),
  filterOpen:false, rows:[], fetchedRows:[], changes:[], schedule:[], done:new Set(), expanded:new Set(),
  jobs:[], loaded:false, more:false, error:'', offline:false, lastSync:null, waiting:false, draftAvailable:false,
  allSubjects:false, subjectQuery:'', clock:today(), entry:null, fetchedEntry:null, routeLoadedAt:null,
};
const PAGE_SIZE = 45;
let sequence = 0;
let switching = 0;
let searchTimer;
let toastTimer;
let installEvent;
let updating = false;
let lastStatus = '';
const themeQuery = matchMedia('(prefers-color-scheme: dark)');

const scope = () => state.board ? (state.repo.demo ? 'local:demo' : state.repo.namespace + ':' + state.user + ':' + state.board.id) : '';
const boardListKey = () => shared?.namespace + ':boards:' + state.user;
const newContext = () => Boolean(state.board) && editRole(state.board.role);
const goType = (route) => route.view + (route.view === 'subject' ? ':' + route.subject : '');
const knownRoute = (name) => Object.hasOwn(VIEWS, name) ? name : 'home';
const validId = (value) => isoId(value) || /^demo-\d+$/.test(value ?? '');
const rememberView = () => {
  if (!state.board) return;
  const view = {filter:{...state.filter}, filterOpen:state.filterOpen, scroll:window.scrollY};
  memories.set(scope() + ':' + goType(state.route),view);
  history.replaceState({...history.state,...view},'');
};

function routeFromLocation() {
  const url = new URL(location.href);
  const value = url.searchParams.get('board');
  const subject = url.searchParams.get('subject');
  const date = url.searchParams.get('date');
  const entry = url.searchParams.get('entry');
  const view = knownRoute(url.searchParams.get('view'));
  return {
    board:url.searchParams.get('demo') === '1' ? 'demo' : isoId(value) ? value : null,
    view:view === 'entry' && !validId(entry) || view === 'subject' && !SUBJECTS.includes(subject) ? 'home' : view,
    id:validId(entry) && view === 'entry' ? entry : undefined,
    subject:SUBJECTS.includes(subject) && view === 'subject' ? subject : undefined,
    date:['calendar','agenda'].includes(view) && validDay(date) ? date : undefined,
    tab:view === 'archive' && url.searchParams.get('tab') === 'deleted' ? 'deleted' : undefined,
  };
}

function safeRoute(route) {
  const view = knownRoute(route.view);
  const result = {view};
  if (view === 'entry' && validId(route.id)) result.id = route.id;
  if (view === 'subject' && SUBJECTS.includes(route.subject)) result.subject = route.subject;
  if (view === 'archive' && route.tab === 'deleted' && editRole(state.board?.role)) result.tab = 'deleted';
  if (view === 'calendar' || view === 'agenda') result.date = validDay(route.date) ? route.date : today();
  if (view === 'entry' && !result.id || view === 'subject' && !result.subject) return {view:'home'};
  return result;
}

function replaceHTML(node, html, fallback = false) {
  if (htmlCache.get(node) === html) return;
  const before = document.activeElement;
  const within = node.contains(before);
  const key = within && before.dataset?.key;
  const control = within && before.id;
  const selection = within && typeof before.selectionStart === 'number' ? [before.selectionStart,before.selectionEnd] : null;
  const originalCard = within && before.closest?.('[data-card]');
  const nextId = originalCard?.nextElementSibling?.dataset.card || originalCard?.previousElementSibling?.dataset.card;
  node.innerHTML = html;
  htmlCache.set(node,html);
  if (within) {
    const match = key ? node.querySelector('[data-key="' + CSS.escape(key) + '"]') :
      control ? node.querySelector('#' + CSS.escape(control)) : null;
    if (match) {
      match.focus({preventScroll:true});
      if (selection && typeof match.selectionStart === 'number') match.setSelectionRange(...selection);
    }
    else if (fallback) {
      const next = nextId ? node.querySelector('[data-key="entry-' + CSS.escape(nextId) + '"]') : null;
      (next || $('main')).focus({preventScroll:true});
    }
  }
}

function restoreFocus(trigger) {
  if (trigger?.isConnected && !trigger.disabled && trigger.getClientRects().length && !trigger.closest('dialog:not([open])')) {
    trigger.focus({preventScroll:true});
    return;
  }
  const key = trigger?.dataset?.key;
  const alternative = key ? document.querySelector('[data-key="' + CSS.escape(key) + '"]') : null;
  (alternative || $('main')).focus({preventScroll:true});
}

function renderStatus() {
  const node = $('board-status');
  const messages = [];
  let style = '';
  if (state.offline) {
    style = 'offline';
    const time = state.routeLoadedAt || state.lastSync;
    messages.push(icon('clock') + ' ' + (time ? 'Widok z zapisu · ' + esc(dateStamp(time)) : 'Brak połączenia z tablicą.'));
  } else if (state.error) {
    style = 'error';
    messages.push(icon('alert') + ' ' + esc(state.error));
  } else if (state.waiting) {
    messages.push('Na tablicy są nowe zmiany.');
  }
  if (state.jobs.length) messages.push(button('Do wysłania (' + state.jobs.length + ')',
    {action:'outbox',style:'text-button',glyph:'clock',key:'outbox-status'}));
  if (state.draftAvailable && newContext()) messages.push(button('Wróć do szkicu',
    {action:'add',style:'text-button',glyph:'edit',key:'draft-status-link'}));
  if (state.error || state.offline || state.waiting) messages.push(button('Odśwież',
    {action:'reload',style:'text-button',glyph:'refresh',key:'reload-status'}));
  const html = messages.join(' ');
  if (html !== lastStatus) {
    const previous = document.activeElement?.dataset?.key;
    node.innerHTML = html;
    if (['reload-status','outbox-status','draft-status-link'].includes(previous)) {
      (node.querySelector('[data-key="' + previous + '"]') || $('main')).focus({preventScroll:true});
    }
    lastStatus = html;
  }
  node.hidden = !html;
  node.dataset.state = style;
}

function draw(frame = true) {
  if (frame) {
    const layout = nav(state);
    replaceHTML($('rail-nav'),layout.desktop);
    replaceHTML($('mobile-nav'),layout.mobile);
    const name = state.board?.name || 'Wybierz klasę';
    for (const target of ['class-mobile-name','class-desktop-name']) $(target).textContent = name;
    $('class-initial').textContent = name.slice(0,1).toLocaleUpperCase('pl');
    $('class-desktop-role').textContent = state.repo?.demo ? 'Wersja demonstracyjna' :
      (state.board ? state.board.role === 'viewer' ? 'Klasa · odczyt' : 'Klasa prywatna' : 'Twoje tablice');
    $('topbar-context').textContent = state.repo?.demo ? 'Demo · zapis na tym urządzeniu' :
      (state.board ? 'Wspólny plan klasy' : 'Homeworker');
    document.querySelector('.desktop-add').hidden = !newContext();
    replaceHTML($('page-header'),heading(state));
    replaceHTML($('filters'),state.board ? filters(state) : '');
  }
  renderStatus();
  replaceHTML($('results'),results(state),true);
}

function say(text, label = '', action) {
  if ($('panel').open && !label) { panels.note(text); return; }
  const notice = $('toast');
  clearTimeout(toastTimer);
  $('toast-message').textContent = text;
  const reply = $('toast-action');
  reply.hidden = !label || !action;
  reply.textContent = label;
  reply.onclick = action ? () => {
    clearTimeout(toastTimer);
    notice.hidden = true;
    Promise.resolve(action()).catch((error) => say(explain(error)));
  } : null;
  notice.hidden = false;
  const dismiss = () => {
    if (notice.contains(document.activeElement)) { toastTimer = setTimeout(dismiss,2500); return; }
    notice.hidden = true;
  };
  toastTimer = setTimeout(dismiss,label ? 10000 : 4500);
}

function readPlan() {
  const {route, filter} = state;
  const day = today();
  const common = {day, offset:0, limit:PAGE_SIZE};
  if (route.view === 'calendar') {
    const days = monthGrid(route.date.slice(0,7));
    return {view:'calendar',...common,from:days[0],to:days.at(-1),limit:110};
  }
  if (route.view === 'agenda') {
    const start = monday(route.date);
    return {view:'calendar',...common,from:start,to:shift(start,6),limit:110};
  }
  if (route.view === 'subjects') return {view:'active',...common};
  if (['entry','changes','schedule'].includes(route.view)) return null;
  const view = route.view === 'archive' ? route.tab || 'archive' : ['subject','search'].includes(route.view) ? 'search' : 'active';
  return {view,...common, subject:route.subject || filter.subject, kind:filter.kind, certainty:filter.certainty,
    from:filter.from || filter.to, to:filter.to, q:route.view === 'search' ? filter.q : '',
    scope:route.view === 'home' ? filter.scope : 'all'};
}

function cacheKey(plan) {
  if (state.route.view === 'entry') return scope() + ':cache:entry:' + state.route.id;
  if (!plan) return scope() + ':cache:' + state.route.view;
  return scope() + ':cache:list:' + [plan.view, plan.view === 'calendar' ? plan.from : '',
    plan.view === 'calendar' ? plan.to : ''].join(':');
}

function eligibleForCache(plan) {
  return !plan || (!plan.q && !plan.subject && !plan.kind && !plan.certainty &&
    (plan.view === 'calendar' || (!plan.from && (!plan.scope || plan.scope === 'all'))));
}

function visibleCache(cached, plan) {
  if (!plan || !cached?.rows) return cached;
  return {...cached,rows:cached.rows.filter((entry) => matchesEntry(entry,plan) && scopeMatches(entry,plan.scope,plan.day))};
}

function applyPayload(payload, append = false) {
  if (Object.hasOwn(payload,'entry')) state.fetchedEntry = payload.entry ? normalizeEntry(payload.entry) : null;
  if (payload.rows) {
    const rows = payload.rows.map(normalizeEntry);
    state.fetchedRows = append ? [...new Map([...state.fetchedRows,...rows].map((row) => [row.id,row])).values()] : rows;
  }
  if (payload.changes) state.changes = append ? [...state.changes,...payload.changes] : payload.changes;
  if (payload.schedule) state.schedule = payload.schedule;
  state.more = payload.more || false;
  state.dateMore = Boolean(state.more && ['calendar','agenda'].includes(state.route.view));
  state.loaded = true;
  mergePending();
}

function mergePending() {
  const {route, jobs} = state;
  const plan = readPlan();
  const queue = jobs.map((job) => normalizeEntry({...job.base,...job.data,
    id:job.entry, updated_at:new Date(job.queueTime).toISOString(),
    created_at:job.base?.created_at || new Date(job.queueTime).toISOString(), deleted:false,
    attachments:job.data.attachments.map((asset) =>
      job.files.find((file) => file.id === asset.id) || asset), pending:job.state}));
  const showHere = (entry) => plan && ['active','calendar','search'].includes(plan.view) &&
    (plan.view !== 'calendar' || dateMatches(entry,plan.from,plan.to)) &&
    matchesEntry(entry,plan) && scopeMatches(entry,plan.scope,plan.day);
  const updateMap = new Map(state.fetchedRows.map((entry) => [entry.id,entry]));
  for (const entry of queue) {
    if (showHere(entry)) updateMap.set(entry.id,entry);
    else updateMap.delete(entry.id);
  }
  state.rows = [...updateMap.values()];
  state.entry = route.view === 'entry' ? queue.find((entry) => entry.id === route.id) || state.fetchedEntry : null;
}

async function loadView({more=false,cold=false} = {}) {
  const {repo,board,route} = state;
  if (!repo || !board) { draw(); return; }
  const seq = ++sequence;
  const classScope = scope();
  const plan = readPlan();
  const k = cacheKey(plan);
  const latest = () => seq === sequence && classScope === scope();
  if (cold) {
    state.loaded = false;
    state.more = false;
    state.fetchedRows = [];
    state.fetchedEntry = null;
    state.changes = [];
    state.routeLoadedAt = null;
    mergePending();
    draw();
  }
  let remote = false;
  const cached = async () => {
    if (more || repo.demo) return;
    const local = snapshots.get(k) || await store.get(k).catch(() => null);
    if (local && latest() && !remote && (!state.loaded || state.offline)) {
      state.routeLoadedAt = local.at;
      applyPayload(visibleCache(local.payload,plan));
      draw();
    }
  };
  const firstPaint = cached();
  try {
    let payload;
    if (route.view === 'entry') payload = {entry:await repo.entry(board.id,route.id)};
    else if (route.view === 'schedule') payload = {schedule:await repo.schedule(board.id)};
    else if (route.view === 'changes') {
      const changes = await repo.changes(board.id,more ? state.changes.at(-1)?.id : null);
      payload = {changes,more:changes.length === 30};
    } else {
      const rows = await repo.list(board.id,{...plan,offset:more ? state.offset : 0,limit:plan.limit+1});
      payload = {rows:rows.slice(0,plan.limit),more:rows.length > plan.limit};
    }
    if (!latest()) return;
    remote = true;
    if (plan) state.offset = (more ? state.offset : 0) + payload.rows.length;
    state.error = '';
    state.offline = false;
    state.waiting = false;
    state.lastSync = state.routeLoadedAt = Date.now();
    applyPayload(payload,more);
    if (!repo.demo && eligibleForCache(plan)) {
      const frozen = {...payload, ...(more && plan ? {rows:state.fetchedRows.map((entry) => ({
        ...entry, attachments:entry.attachments.filter((asset) => asset.bucket !== 'hw-photos'),
      }))} : {}), ...(more && route.view === 'changes' ? {changes:state.changes} : {})};
      const value = {at:state.routeLoadedAt,payload:frozen};
      snapshots.set(k,value);
      store.put(k,value).catch(() => {});
    }
    draw();
    maybeRemind();
  } catch (error) {
    await firstPaint;
    if (!latest()) return;
    if (error.code === 'HW_ACCESS' || error.code === 'HW_SESSION') {
      await forgetAccess(classScope,board.id,explain(error));
      return;
    }
    state.offline = Boolean(error.transient || !navigator.onLine);
    state.error = state.offline ? '' : explain(error);
    if (state.entry?.pending) state.loaded = true;
    if (state.offline && !state.loaded && plan && ['active','search','archive'].includes(plan.view)) {
      const activeKey = scope() + ':cache:list:active::';
      const snapshot = snapshots.get(activeKey) || await store.get(activeKey).catch(() => null);
      if (snapshot && latest() && plan.view !== 'archive') {
        state.routeLoadedAt = snapshot.at;
        applyPayload(visibleCache(snapshot.payload,plan));
      }
    }
    if (latest()) {
      if (!state.loaded && !state.error) state.error = 'Nie zapisano jeszcze tego widoku na tym urządzeniu.';
      draw();
    }
  }
}

async function refresh(force = false) {
  const {board,repo} = state;
  if (!board || !repo || updating || (!force && (editor.openNow || panels.openNow || document.hidden))) return;
  updating = true;
  const classScope = scope();
  try {
    const metadata = await repo.info(board.id);
    if (classScope !== scope()) return;
    const changed = metadata.revision !== state.board.revision || state.clock !== today();
    const comeback = state.offline || Boolean(state.error);
    state.clock = today();
    updateBoard(metadata,false);
    if (!force && !comeback && (changed || state.waiting) && $('results').contains(document.activeElement) &&
      document.activeElement !== $('main')) {
      state.waiting = true;
      renderStatus();
    } else if (force || changed || comeback || state.waiting) {
      await Promise.all([loadView(),loadSchedule(classScope)]);
    }
  } catch (error) {
    if (classScope !== scope()) return;
    if (error.code === 'HW_ACCESS' || error.code === 'HW_SESSION') await forgetAccess(classScope,board.id,explain(error));
    else {
      state.offline = Boolean(error.transient || !navigator.onLine);
      if (!state.offline) state.error = explain(error);
      renderStatus();
    }
  } finally { updating = false; }
  if (classScope === scope()) editor.sync();
}

async function loadSchedule(classScope) {
  const {repo,board} = state;
  if (!board || !repo) return;
  const key = classScope + ':cache:schedule';
  try {
    const rows = await repo.schedule(board.id);
    if (scope() === classScope) state.schedule = rows;
    if (!repo.demo) store.put(key,{at:Date.now(),payload:{schedule:rows}}).catch(() => {});
  } catch {
    const saved = await store.get(key).catch(() => null);
    if (saved && classScope === scope()) state.schedule = saved.payload.schedule;
  }
}

async function forgetAccess(classScope, boardId, message) {
  state.boards = state.boards.filter((board) => board.id !== boardId);
  cacheBoards();
  for (const key of snapshots.keys()) if (key.startsWith(classScope + ':cache:')) snapshots.delete(key);
  store.clearPrefix(classScope + ':cache:').catch(() => {});
  if (classScope === scope()) {
    state.board = null;
    state.repo = null;
    state.offline = false;
    state.jobs = [];
    state.draftAvailable = false;
    state.error = message;
    state.rows = state.fetchedRows = [];
    state.entry = state.fetchedEntry = null;
    draw();
  }
}

async function pending() {
  const classScope = scope();
  if (!classScope) return;
  const [jobs,draft] = await Promise.all([store.list(classScope + ':outbox:').catch(() => []),
    store.get(draftKey(classScope)).catch(() => null)]);
  if (scope() !== classScope) return;
  state.jobs = jobs;
  state.draftAvailable = Boolean(draft?.draft?.title || draft?.draft?.assets?.length);
  mergePending();
  draw();
}

function entryFor(key) {
  return [state.entry,...state.rows].find((entry) => entry?.id === key) || null;
}

function applyEntry(raw) {
  const entry = normalizeEntry(raw);
  const index = state.fetchedRows.findIndex((row) => row.id === entry.id);
  const plan = readPlan();
  const eligible = plan && (plan.view === 'deleted' ? entry.deleted : !entry.deleted) &&
    matchesEntry(entry,plan) && scopeMatches(entry,plan.scope,plan.day);
  if (index >= 0 && !eligible) state.fetchedRows.splice(index,1);
  else if (index >= 0) state.fetchedRows[index] = entry;
  else if (eligible && ['active','search','calendar'].includes(plan.view)) state.fetchedRows.unshift(entry);
  if (state.route.id === entry.id) state.fetchedEntry = entry;
  if (!state.repo.demo && !entry.pending) {
    const key = scope() + ':cache:entry:' + entry.id;
    const value = {at:Date.now(),payload:{entry:raw}};
    snapshots.set(key,value);
    store.put(key,value).catch(() => {});
  }
  mergePending();
  draw();
}

async function invalidateCache() {
  const prefix = scope() + ':cache:';
  for (const key of snapshots.keys()) if (key.startsWith(prefix)) snapshots.delete(key);
  await store.clearPrefix(prefix).catch(() => {});
}

function afterSave(entry, editing, repeat, message) {
  applyEntry(entry);
  pending();
  say(message || (repeat > 1 ? 'Zapisano ' + repeat + ' tygodniowe wpisy' : editing ? 'Zapisano zmiany' : 'Dodano wpis'),
    'Pokaż',() => go({view:'entry',id:entry.id}));
  if (state.route.view !== 'entry') loadView();
}

async function setDone(input) {
  const key = input.dataset.done;
  const classScope = scope();
  const complete = input.checked;
  const mutate = async () => {
    const existing = await store.get(classScope + ':done');
    const change = new Set(Array.isArray(existing) ? existing : state.done);
    if (complete) change.add(key);
    else change.delete(key);
    await store.put(classScope + ':done',[...change]);
    return change;
  };
  try {
    const updated = await (navigator.locks ? navigator.locks.request(classScope + ':done',mutate) : mutate());
    if (scope() !== classScope) return;
    state.done = updated;
    draw(false);
    const change = (checked) => setDone({dataset:{done:key},checked});
    say(complete ? 'Zrobione na tym urządzeniu' : 'Wpis znowu otwarty','Cofnij',() => {
      if (classScope === scope()) return change(!complete);
    });
  } catch (error) {
    input.checked = !complete;
    say(explain(error));
  }
}

function cacheBoards() {
  if (shared && state.user) store.put(boardListKey(),state.boards).catch(() => {});
}

function updateBoard(board, render = true) {
  if (state.board?.id === board.id) state.board = {...state.board,...board};
  if (board.id !== 'demo') {
    state.boards = [board,...state.boards.filter((existing) => existing.id !== board.id)];
    cacheBoards();
  }
  if (render) draw();
}

async function selectBoard(value, {route={view:'home'},replace=false,fromHistory=false} = {}) {
  const request = ++switching;
  sequence++;
  clearTimeout(searchTimer);
  clearTimeout(toastTimer);
  $('toast').hidden = true;
  const board = typeof value === 'string' ? (value === 'demo' ? await demo.info() : state.boards.find((item) => item.id === value)) : value;
  if (request !== switching) return;
  if (!board) return;
  let user = state.user;
  if (board.id !== 'demo') user = (await shared?.session().catch(() => null))?.user?.id || user;
  if (request !== switching) return;
  state.user = user;
  state.board = board;
  state.repo = board.id === 'demo' ? demo : shared;
  state.schedule = [];
  state.jobs = [];
  state.error = '';
  state.offline = false;
  state.waiting = false;
  state.draftAvailable = false;
  state.done = new Set();
  state.expanded = new Set();
  state.lastSync = null;
  state.route = safeRoute(route);
  const remembered = fromHistory ? history.state : memories.get(scope() + ':' + goType(state.route));
  state.filter = {...emptyFilter(),...remembered?.filter};
  state.filterOpen = Boolean(remembered?.filterOpen);
  updateBoard(board,false);
  const classScope = scope();
  store.put('active-board',board.id).catch(() => {});
  if (!fromHistory) history[replace ? 'replaceState' : 'pushState']({filter:state.filter,filterOpen:state.filterOpen},'',routeLink(board.id,state.route));
  const done = async () => {
    const saved = await store.get(classScope + ':done').catch(() => null);
    if (classScope !== scope()) return;
    const previous = legacyRead(state.repo.demo ? 'homeworker-done-v1-demo' : 'homeworker-done-v1',[]);
    state.done = new Set(Array.isArray(saved) ? saved : Array.isArray(previous) ? previous : []);
    draw(false);
  };
  window.scrollTo(0,0);
  await Promise.all([loadView({cold:true}),pending(),done(),loadSchedule(classScope)]);
  if (classScope !== scope()) return;
  if (remembered?.scroll) window.scrollTo(0,remembered.scroll);
  if (!state.repo.demo) refresh();
}

function go(route,{replace=false,historyState=null,restoreScroll=false,focus=true} = {}) {
  if (!state.board && route.view !== 'home') { panels.classes(); return; }
  if (editor.openNow) return;
  const next = safeRoute(route);
  if (!historyState) rememberView();
  const memory = historyState || memories.get(scope() + ':' + goType(next));
  const same = goType(state.route) === goType(next);
  state.route = next;
  if (!same || historyState) {
    state.filter = {...emptyFilter(),...memory?.filter};
    state.filterOpen = Boolean(memory?.filterOpen);
  }
  if (!historyState && state.board) history[replace ? 'replaceState' : 'pushState'](
    {filter:state.filter,filterOpen:state.filterOpen},'',routeLink(state.board.id,next));
  panels.close(false);
  clearTimeout(searchTimer);
  if (focus) window.scrollTo(0,0);
  loadView({cold:true}).then(() => {
    if (restoreScroll && memory?.scroll) window.scrollTo(0,memory.scroll);
  });
  if (focus) requestAnimationFrame(() => (next.view === 'search' ? $('entry-search') : $('main'))?.focus({preventScroll:true}));
}

async function action(name, node) {
  const value = node.dataset.value;
  if (node.closest('#editor')) { await editor.action(name,node); await pending(); return; }
  switch (name) {
    case 'add':
      if (!newContext()) { panels.classes(node); break; }
      await editor.open({trigger:node,date:validDay(value) ? value :
        ['agenda','calendar'].includes(state.route.view) ? state.route.date : null,
        subject:state.route.subject || state.filter.subject});
      break;
    case 'switch-board': panels.close(false); rememberView(); await selectBoard(value); break;
    case 'filter-toggle':
      state.filterOpen = !state.filterOpen; rememberView(); draw(); break;
    case 'scope': state.filter.scope = value; rememberView(); await loadView(); break;
    case 'clear-filters':
      state.filter = {...emptyFilter(),q:state.filter.q}; rememberView(); await loadView(); break;
    case 'clear-filter':
      state.filter[value] = emptyFilter()[value];
      if (value === 'from') state.filter.to = '';
      rememberView();
      await loadView();
      break;
    case 'clear-search':
      state.filter.q = ''; rememberView(); await loadView(); $('entry-search')?.focus(); break;
    case 'load-more': await loadView({more:true}); break;
    case 'reload': await refresh(true); break;
    case 'calendar-today': go({...state.route,date:today()},{focus:false}); break;
    case 'calendar-shift': {
      const date = state.route.date;
      const step = Number(value);
      const next = state.route.view === 'agenda' ? shift(date,step*7) : moveMonth(date.slice(0,7),step) + '-01';
      if (validDay(next)) go({...state.route,date:next},{focus:false});
      break;
    }
    case 'pick-date': go({view:'calendar',date:value},{focus:false}); break;
    case 'subjects-all': state.allSubjects = !state.allSubjects; draw(); break;
    case 'favorite': {
      const current = state.prefs.favorites;
      state.prefs.favorites = current.includes(value) ? current.filter((subject) => subject !== value) : [...current,value];
      savePrefs(); draw(); break;
    }
    default: await panels.action(name,node); break;
  }
}

document.addEventListener('click',(event) => {
  const node = event.target.closest('[data-action],[data-go]');
  if (!node || node.disabled || event.button > 0) return;
  if (node.matches('a') && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) return;
  if (node.dataset.go) {
    const {go:view,value,id:entry} = node.dataset;
    if (node.matches('a')) event.preventDefault();
    go({view,id:entry,subject:view === 'subject' ? value : undefined,
      date:['calendar','agenda'].includes(view) ? value : undefined,tab:view === 'archive' ? value : undefined});
  } else action(node.dataset.action,node).catch((error) => say(explain(error)));
});
document.addEventListener('submit',(event) => {
  if (event.target.id !== 'filters-fields') return;
  event.preventDefault();
  const values = Object.fromEntries(new FormData(event.target));
  if (values.from && values.to && values.from > values.to) { say('Data końcowa musi nastąpić po początkowej.'); return; }
  Object.assign(state.filter,values,{hideDone:Boolean(values.hideDone)});
  rememberView();
  loadView();
});
document.addEventListener('input',(event) => {
  const target = event.target;
  if (target.id === 'entry-search') {
    state.filter.q = target.value;
    rememberView();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadView(),220);
  } else if (target.id === 'subject-query') {
    state.subjectQuery = target.value;
    draw(false);
  }
});
document.addEventListener('change',(event) => {
  if (event.target.dataset.done) setDone(event.target);
});
document.addEventListener('toggle',(event) => {
  const entry = event.target.dataset?.expand;
  if (entry) event.target.open ? state.expanded.add(entry) : state.expanded.delete(entry);
},true);
document.addEventListener('keydown',(event) => {
  const value = event.target.matches('.calendar-day') ? event.target.dataset.value : '';
  const direction = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key];
  if (value && direction) {
    const next = $('results').querySelector('[data-key="day-' + shift(value,direction) + '"]');
    if (next) {
      event.preventDefault();
      event.target.tabIndex = -1;
      next.tabIndex = 0;
      next.focus();
    }
  }
});
window.addEventListener('popstate',async (event) => {
  const next = routeFromLocation();
  if (editor.openNow) await editor.close();
  if (next.board && next.board !== state.board?.id) {
    if (next.board === 'demo' || state.boards.some((board) => board.id === next.board)) {
      await selectBoard(next.board,{route:next,fromHistory:true});
    } else {
      sequence++;
      state.board = state.repo = null;
      state.error = 'Do tej klasy potrzebujesz zaproszenia.';
      draw();
    }
  } else go(next,{historyState:event.state || {},restoreScroll:true});
});

function applyTheme() {
  const dark = state.prefs.theme === 'dark' || (state.prefs.theme === 'system' && themeQuery.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.classList.toggle('compact',state.prefs.compact);
  document.querySelector('meta[name=theme-color]').content = dark ? '#17141e' : '#f8f7fb';
}
function savePrefs() {
  store.put('preferences',{...state.prefs}).catch((error) => say(explain(error)));
}

async function maybeRemind() {
  if (!state.prefs.notify || state.route.view !== 'home' || !state.loaded || !state.board || document.hidden) return;
  const day = today();
  const due = state.rows.filter((entry) => entry.actionable && entry.status !== 'cancelled' &&
    !entry.pending && !state.done.has(entry.id) && entry.date_mode === 'exact' && entry.due_start === day);
  if (!due.length) return;
  const key = scope() + ':reminder:' + day;
  try {
    if (await store.get(key)) return;
    await store.put(key,true);
    const message = 'Na dziś: ' + due.length + ' do zrobienia.';
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration && 'Notification' in window && Notification.permission === 'granted') {
      await registration.showNotification('Homeworker', {body:message,icon:'./icon-192.png',
        tag:'homeworker-today',data:{url:routeLink(state.board.id,{view:'home'})}});
    } else say(message);
  } catch {
    // Permission and private-browsing behavior vary. The plan itself still renders the same deadlines.
  }
}

window.addEventListener('beforeinstallprompt',(event) => { event.preventDefault(); installEvent = event; });
window.addEventListener('appinstalled',() => { installEvent = null; });
async function install() {
  if (!installEvent) { panels.installHelp(); return; }
  const prompt = installEvent;
  installEvent = null;
  await prompt.prompt();
}
function measureViewport() {
  document.documentElement.style.setProperty('--visible-height',(window.visualViewport?.height || window.innerHeight) + 'px');
}
window.visualViewport?.addEventListener('resize',measureViewport);
window.addEventListener('resize',measureViewport);
themeQuery.addEventListener('change',applyTheme);
window.addEventListener('online',() => refresh(true));
window.addEventListener('offline',() => { if (!state.repo?.demo) { state.offline = true; renderStatus(); } });
document.addEventListener('visibilitychange',() => { if (!document.hidden) refresh(); });
setInterval(() => refresh(),30000);

const ui = {state,shared,scope,restoreFocus,entryFor,go,selectBoard,updateBoard,applyTheme,savePrefs,refresh,
  pending,applyEntry,afterSave,invalidateCache,say,install,setSchedule:(rows) => { state.schedule = rows; draw(false); }};
const editor = new Editor(ui);
ui.editor = editor;
const panels = new Panels(ui);

async function init() {
  document.querySelectorAll('[data-icon]').forEach((node) => { node.innerHTML = icon(node.dataset.icon); });
  measureViewport();
  history.scrollRestoration = 'manual';
  const saved = await store.get('preferences').catch(() => null);
  Object.assign(state.prefs,saved || {});
  if (!['system','dark','light'].includes(state.prefs.theme)) state.prefs.theme = 'system';
  for (const name of ['recent','favorites']) {
    state.prefs[name] = Array.isArray(state.prefs[name]) ? state.prefs[name].filter((value) => SUBJECTS.includes(value)) : [];
  }
  applyTheme();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).catch(() => {});

  const wanted = routeFromLocation();
  const invite = inviteToken(location.href);
  if (wanted.board === 'demo' || (!shared && !wanted.board && !invite)) {
    await selectBoard('demo',{route:wanted,replace:true});
    return;
  }
  if (shared) {
    const session = await shared.session().catch(() => null);
    state.user = session?.user?.id || '';
    if (state.user) {
      state.boards = await store.get(boardListKey()).catch(() => []) || [];
      const preferred = wanted.board || await store.get('active-board').catch(() => null);
      if (!invite && (preferred === 'demo' || state.boards.some((item) => item.id === preferred))) {
        await selectBoard(preferred,{route:wanted,replace:true});
      }
      shared.boards().then((boards) => {
        state.boards = boards;
        cacheBoards();
        if (state.board && !state.repo.demo && !boards.some((board) => board.id === state.board.id)) {
          forgetAccess(scope(),state.board.id,'Dostęp do tej klasy został odebrany.');
        } else if (!state.board && !invite) {
          const first = wanted.board ? boards.find((board) => board.id === wanted.board) : boards[0];
          if (first) selectBoard(first,{route:wanted,replace:true}).catch((error) => say(explain(error)));
        }
      }).catch(() => {});
    }
  }
  if (!state.board) {
    if (wanted.board && !state.boards.some(({id}) => id === wanted.board)) {
      state.error = 'Otwórz aktualne zaproszenie, aby uzyskać dostęp do klasy.';
    }
    draw();
  }
  if (invite) panels.invitation(invite);
}

init().catch((error) => {
  $('results').textContent = 'Nie udało się otworzyć planu. ' + explain(error);
});
