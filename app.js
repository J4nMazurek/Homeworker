import {SUBJECTS, canComplete, dateMatches, dateStamp, id, isoId, matchesEntry, monday, monthGrid, moveMonth, normalizeEntry,
  shift, today, validDay} from './model.js';
import {DemoRepository, SharedRepository, browserVoter, deployment, explain, legacyRead, store} from './data.js';
import {Editor, draftKey} from './editor.js';
import {Panels} from './panels.js';
import {VIEWS, button, commentList, esc, filters, heading, icon, nav, results, routeLink, scopeMatches} from './views.js';

const $ = (name) => document.getElementById(name);
const emptyFilter = () => ({q:'',subject:'',kind:'',certainty:'',from:'',to:'',hideDone:false,scope:'all'});
const defaults = {opaque:false, compact:false, alarm:0, notify:false, recent:[], favorites:[]};
const config = deployment();
const shared = config ? new SharedRepository(config) : null;
const demo = new DemoRepository();
const memories = new Map();
const snapshots = new Map();
const htmlCache = new WeakMap();
const state = {
  prefs:{...defaults}, board:null, repo:new URLSearchParams(location.search).get('demo') === '1' ? demo : shared || demo, route:{view:'home'}, filter:emptyFilter(),
  filterOpen:false, rows:[], fetchedRows:[], changes:[], done:new Set(), voting:new Set(), thread:null,
  jobs:[], loaded:false, more:false, error:'', offline:false, lastSync:null, waiting:false, draftAvailable:false,
  allSubjects:false, subjectQuery:'', clock:today(), entry:null, fetchedEntry:null, routeLoadedAt:null,
};
const PAGE_SIZE = 45;
let sequence = 0;
let searchTimer;
let toastTimer;
let installEvent;
let updating = false;
let lastStatus = '';
const commentDrafts = new Map();

const scope = () => state.board ? (state.repo.demo ? 'local:demo' : state.repo.namespace + ':open:' + state.board.id) : '';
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
  const subject = url.searchParams.get('subject');
  const date = url.searchParams.get('date');
  const entry = url.searchParams.get('entry');
  const view = knownRoute(url.searchParams.get('view'));
  return {
    view:view === 'entry' && !validId(entry) || view === 'subject' && !SUBJECTS.includes(subject) ? 'home' : view,
    id:validId(entry) && view === 'entry' ? entry : undefined,
    reply:view === 'entry' && url.searchParams.get('comments') === '1',
    subject:SUBJECTS.includes(subject) && view === 'subject' ? subject : undefined,
    date:['calendar','agenda'].includes(view) && validDay(date) ? date : undefined,
    tab:view === 'archive' && url.searchParams.get('tab') === 'deleted' ? 'deleted' : undefined,
  };
}

function safeRoute(route) {
  const view = knownRoute(route.view);
  const result = {view};
  if (view === 'entry' && validId(route.id) && (state.repo.demo || isoId(route.id))) {
    result.id = route.id;
    if (route.reply) result.reply = true;
  }
  if (view === 'subject' && SUBJECTS.includes(route.subject)) result.subject = route.subject;
  if (view === 'archive' && route.tab === 'deleted') result.tab = 'deleted';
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
  if (state.draftAvailable && state.board) messages.push(button('Wróć do szkicu',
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
    replaceHTML($('desktop-nav'),layout.desktop);
    replaceHTML($('mobile-nav'),layout.mobile);
    document.querySelector('.desktop-add').disabled = !state.board;
    replaceHTML($('page-header'),heading(state));
    replaceHTML($('filters'),state.board ? filters(state) : '');
  }
  renderStatus();
  replaceHTML($('results'),results(state),true);
  drawDiscussion();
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
  if (['entry','changes'].includes(route.view)) return null;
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
    if (route.view === 'entry') loadComments();
    maybeRemind();
  } catch (error) {
    await firstPaint;
    if (!latest()) return;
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
      if (route.view === 'entry') loadComments();
    }
  }
}

async function refresh(force = false) {
  const {board,repo} = state;
  if (updating || (!force && (editor.openNow || panels.openNow || document.hidden))) return;
  if (!board) { if (force || state.offline) await openBoard(); return; }
  updating = true;
  try {
    const metadata = await repo.info();
    if (metadata.id !== board.id) { await activate(metadata); return; }
    const changed = metadata.revision !== board.revision || state.clock !== today();
    const comeback = state.offline || Boolean(state.error);
    state.clock = today();
    state.board = metadata;
    if (!force && !comeback && (changed || state.waiting) && $('results').contains(document.activeElement)) {
      state.waiting = true;
      renderStatus();
    } else if (force || changed || comeback || state.waiting) await loadView();
  } catch (error) {
    state.offline = Boolean(error.transient || !navigator.onLine);
    state.error = state.offline ? '' : explain(error);
    renderStatus();
  } finally { updating = false; }
  editor.sync();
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

function updateSocial(key, changes, persist = true) {
  const entry = entryFor(key);
  if (entry && !entry.deleted && !entry.pending) applyEntry({...entry,...changes},persist);
}

async function voteFor(key, direction) {
  const entry = entryFor(key);
  if (!entry || entry.pending || entry.deleted || state.voting.has(key) || ![-1,1].includes(direction)) return;
  const {board,repo} = state;
  const previous = {upvotes:entry.upvotes,downvotes:entry.downvotes,my_vote:entry.my_vote};
  const next = entry.my_vote === direction ? 0 : direction;
  state.voting.add(key);
  updateSocial(key,{
    upvotes:previous.upvotes - Number(previous.my_vote === 1) + Number(next === 1),
    downvotes:previous.downvotes - Number(previous.my_vote === -1) + Number(next === -1),
    my_vote:next,
  },false);
  try {
    const result = await repo.vote(board.id,key,next);
    if (state.board?.id === board.id) updateSocial(key,result);
  } catch (error) {
    if (state.board?.id === board.id) updateSocial(key,previous);
    say(explain(error));
  } finally {
    state.voting.delete(key);
    draw(false);
  }
}

function threadKey(entry) { return scope() + ':comments:' + entry; }

function currentThread(thread) {
  return state.thread === thread && ! $('discussion').hidden;
}

function commentMessage(text) {
  $('comment-message').textContent = text;
  $('comment-message').hidden = !text;
}

function drawDiscussion() {
  const {entry,route} = state;
  const visible = Boolean(route.view === 'entry' && entry && !entry.deleted && !entry.pending);
  $('discussion').hidden = !visible;
  if (!visible) return;
  if (state.thread?.entry !== entry.id) {
    const draft = commentDrafts.get(entry.id);
    state.thread = {entry:entry.id,rows:[],loading:true,more:false,serial:0,request:draft?.request};
    $('comment-body').value = draft?.text || '';
    $('comment-send').disabled = false;
    commentMessage('');
  }
  $('comment-count').textContent = String(entry.comment_count);
  replaceHTML($('comments'),commentList(state.thread),true);
}

function scrollToDiscussion() {
  if ($('discussion').hidden) return;
  $('discussion-heading').focus({preventScroll:true});
  $('discussion').scrollIntoView({block:'start'});
}

async function loadComments(more = false) {
  const thread = state.thread;
  if (!thread || !currentThread(thread) || thread.fetching || thread.writing) return;
  const {repo,board} = state;
  const seq = ++thread.serial;
  const alive = () => currentThread(thread) && seq === thread.serial;
  thread.fetching = true;
  try {
    if (!more && !thread.rows.length && !repo.demo) {
      const saved = await store.get(threadKey(thread.entry)).catch(() => null);
      if (saved && alive()) {
        Object.assign(thread,saved,{loading:false});
        drawDiscussion();
      }
    }
    const rows = await repo.comments(board.id,thread.entry,more ? thread.rows.at(-1)?.id : null);
    if (!alive()) return;
    thread.rows = more ? [...new Map([...thread.rows,...rows].map((row) => [row.id,row])).values()] : rows;
    thread.more = rows.length === 25;
    thread.error = '';
    if (!repo.demo && !more) saveThread(thread);
  } catch (error) {
    if (alive()) thread.error = explain(error);
  } finally {
    thread.fetching = false;
    if (alive()) {
      thread.loading = false;
      drawDiscussion();
    }
  }
}

function saveThread(thread) {
  if (!state.repo.demo) store.put(threadKey(thread.entry),{rows:thread.rows.slice(0,25),more:thread.more || thread.rows.length>25}).catch(() => {});
}

async function postComment() {
  const thread = state.thread;
  if (!thread || !currentThread(thread) || thread.writing) return;
  const input = $('comment-body');
  const body = input.value.trim();
  if (!body) {
    commentMessage('Wpisz treść komentarza.');
    input.focus();
    return;
  }
  const {repo,board} = state;
  if (thread.request?.body !== body) thread.request = {id:id(),body};
  commentDrafts.set(thread.entry,{text:input.value,request:thread.request});
  thread.serial++;
  thread.writing = true;
  $('comment-send').disabled = true;
  commentMessage('');
  try {
    const posted = await repo.addComment(board.id,thread.entry,thread.request.id,body);
    const draft = commentDrafts.get(thread.entry);
    if (draft?.text.trim() === body) commentDrafts.delete(thread.entry);
    thread.request = null;
    if (!currentThread(thread)) return;
    if (input.value.trim() === body) input.value = '';
    if (!posted.deleted && !thread.rows.some((row) => row.id === posted.id)) {
      thread.rows.unshift(posted);
      updateSocial(thread.entry,{comment_count:state.entry.comment_count+1});
      saveThread(thread);
    }
    commentMessage(posted.deleted ? 'Ten komentarz został już usunięty.' : 'Dodano komentarz.');
  } catch (error) {
    if (currentThread(thread)) commentMessage(explain(error));
  } finally {
    thread.writing = false;
    thread.loading = false;
    if (currentThread(thread)) {
      $('comment-send').disabled = false;
      drawDiscussion();
    }
  }
}

function confirmCommentRemoval(key, trigger) {
  const thread = state.thread;
  if (!thread || thread.writing || !thread.rows.some((row) => row.id === key)) return;
  const {board,repo} = state;
  panels.confirm('Usunąć komentarz?','Zniknie z tego wpisu dla wszystkich.',async () => {
    thread.serial++;
    await repo.deleteComment(board.id,thread.entry,key);
    if (!currentThread(thread)) return;
    thread.rows = thread.rows.filter((row) => row.id !== key);
    updateSocial(thread.entry,{comment_count:Math.max(0,state.entry.comment_count-1)});
    saveThread(thread);
    commentMessage('Usunięto komentarz.');
  },'Usuń komentarz',trigger);
}

function applyEntry(raw, persist = true) {
  const previous = entryFor(raw.id);
  const social = previous ? {my_vote:previous.my_vote, upvotes:previous.upvotes,
    downvotes:previous.downvotes, comment_count:previous.comment_count} : {};
  const entry = normalizeEntry({...social,...raw});
  const index = state.fetchedRows.findIndex((row) => row.id === entry.id);
  const plan = readPlan();
  const eligible = plan && (plan.view === 'deleted' ? entry.deleted : !entry.deleted) &&
    matchesEntry(entry,plan) && scopeMatches(entry,plan.scope,plan.day);
  if (index >= 0 && !eligible) state.fetchedRows.splice(index,1);
  else if (index >= 0) state.fetchedRows[index] = entry;
  else if (eligible && ['active','search','calendar'].includes(plan.view)) state.fetchedRows.unshift(entry);
  if (state.route.id === entry.id) state.fetchedEntry = entry;
  if (persist && !state.repo.demo && !entry.pending) {
    const key = scope() + ':cache:entry:' + entry.id;
    const value = {at:Date.now(),payload:{entry}};
    snapshots.set(key,value);
    store.put(key,value).catch(() => {});
  }
  mergePending();
  draw();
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

async function migrateDeviceData() {
  const {board,repo} = state;
  if (repo.demo) return;
  const target = scope();
  const marker = target + ':migrated';
  try {
    if (await store.get(marker)) return;
    const formerUser = (await store.get(repo.namespace + ':session'))?.user?.id;
    if (isoId(formerUser)) {
      const prefix = repo.namespace + ':' + formerUser + ':' + board.id;
      const keys = await store.keys(prefix + ':');
      for (const key of keys) {
        const suffix = key.slice(prefix.length);
        if (!/^:(done$|draft:|outbox:|cache:)/.test(suffix) || await store.get(target + suffix) !== undefined) continue;
        const saved = await store.get(key);
        if (suffix.startsWith(':outbox:')) saved.scope = target;
        if (saved !== undefined) await store.put(target + suffix,saved);
      }
    }
    await store.put(marker,true);
  } catch { /* Older device data is optional and may be unavailable in private browsing. */ }
}

async function activate(board) {
  sequence++;
  state.board = board;
  state.done = new Set();
  state.jobs = [];
  state.error = '';
  state.route = safeRoute(routeFromLocation());
  state.filter = {...emptyFilter(),...history.state?.filter};
  state.filterOpen = Boolean(history.state?.filterOpen);
  const localScope = scope();
  history.replaceState(history.state || {},'',routeLink(board.id,state.route));
  if (!state.repo.demo) store.put(state.repo.namespace + ':public-board',board).catch(() => {});
  await migrateDeviceData();
  const done = async () => {
    const saved = await store.get(localScope + ':done').catch(() => null);
    if (localScope !== scope()) return;
    const older = legacyRead(state.repo.demo ? 'homeworker-done-v1-demo' : 'homeworker-done-v1',[]);
    state.done = new Set(Array.isArray(saved) ? saved : Array.isArray(older) ? older : []);
    draw(false);
  };
  await Promise.all([loadView({cold:true}),pending(),done()]);
  if (state.route.reply) scrollToDiscussion();
  if (!state.repo.demo && !state.offline) editor.sync();
}

async function openBoard() {
  if (updating) return;
  updating = true;
  try {
    const {repo} = state;
    const key = repo.namespace + ':public-board';
    let cached = repo.demo ? null : await store.get(key).catch(() => null);
    if (!isoId(cached?.id)) cached = null;
    if (cached) {
      await activate(cached);
    } else {
      await activate(await repo.info());
    }
  } catch (error) {
    state.offline = Boolean(error.transient || !navigator.onLine);
    state.error = explain(error);
    draw();
  } finally { updating = false; }
}

function go(route,{replace=false,historyState=null,restoreScroll=false,focus=true} = {}) {
  if (!state.board) return;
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
    if (state.route !== next) return;
    if (restoreScroll && memory?.scroll) window.scrollTo(0,memory.scroll);
    else if (next.reply) scrollToDiscussion();
  });
  if (focus && !next.reply) requestAnimationFrame(() => (next.view === 'search' ? $('entry-search') : $('main'))?.focus({preventScroll:true}));
}

async function action(name, node) {
  const value = node.dataset.value;
  if (node.closest('#editor')) { await editor.action(name,node); await pending(); return; }
  switch (name) {
    case 'add':
      if (!state.board) break;
      await editor.open({trigger:node,date:validDay(value) ? value :
        ['agenda','calendar'].includes(state.route.view) ? state.route.date : null,
        subject:state.route.subject || state.filter.subject});
      break;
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
    case 'vote': await voteFor(node.dataset.id,Number(value)); break;
    case 'comments-more': await loadComments(true); break;
    case 'remove-comment': confirmCommentRemoval(Number(node.dataset.id),node); break;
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
      date:['calendar','agenda'].includes(view) ? value : undefined,tab:view === 'archive' ? value : undefined,
      reply:node.dataset.jump === 'comments'});
  } else action(node.dataset.action,node).catch((error) => say(explain(error)));
});
document.addEventListener('submit',(event) => {
  if (event.target.id === 'comment-form') { event.preventDefault(); postComment(); return; }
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
  } else if (target.id === 'comment-body' && state.thread) {
    commentDrafts.set(state.thread.entry,{text:target.value,request:state.thread.request});
  } else if (target.id === 'subject-query') {
    state.subjectQuery = target.value;
    draw(false);
  }
});
document.addEventListener('change',(event) => {
  if (event.target.dataset.done) setDone(event.target);
});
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
  go(next,{historyState:event.state || {},restoreScroll:true});
});

function applyAppearance() {
  document.documentElement.classList.toggle('compact',state.prefs.compact);
  document.documentElement.classList.toggle('opaque',state.prefs.opaque);
}
function savePrefs() {
  store.put('preferences',{...state.prefs}).catch((error) => say(explain(error)));
}

async function maybeRemind() {
  if (!state.prefs.notify || state.route.view !== 'home' || !state.loaded || !state.board || document.hidden) return;
  const day = today();
  const due = state.rows.filter((entry) => canComplete(entry) && entry.status !== 'cancelled' &&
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
window.addEventListener('online',() => refresh(true));
window.addEventListener('offline',() => { if (!state.repo?.demo) { state.offline = true; renderStatus(); } });
document.addEventListener('visibilitychange',() => { if (!document.hidden) refresh(); });
setInterval(() => refresh(),30000);

const ui = {state,scope,restoreFocus,entryFor,go,applyAppearance,savePrefs,refresh,
  pending,applyEntry,afterSave,say,install};
const editor = new Editor(ui);
ui.editor = editor;
const panels = new Panels(ui);

async function init() {
  document.querySelectorAll('[data-icon]').forEach((node) => { node.innerHTML = icon(node.dataset.icon); });
  measureViewport();
  history.scrollRestoration = 'manual';
  const saved = await store.get('preferences').catch(() => null);
  Object.assign(state.prefs,saved || {});
  delete state.prefs.theme;
  for (const name of ['recent','favorites']) {
    state.prefs[name] = Array.isArray(state.prefs[name]) ? state.prefs[name].filter((value) => SUBJECTS.includes(value)) : [];
  }
  applyAppearance();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).catch(() => {});

  state.route = safeRoute(routeFromLocation());
  draw();
  state.repo.voter = await browserVoter();
  await openBoard();
}

init().catch((error) => {
  $('results').textContent = 'Nie udało się otworzyć planu. ' + explain(error);
});
