import {ACTIVITY, CHANGE, CONFIDENCE, GROUP_LABEL, SUBJECTS, WEEKDAYS, WEEK_SHORT, arrange, canComplete, cap, dateMatches,
  dateStamp, dateText, dayLabel, detailsParts, fold, fullDate, isAssessment, isDateRange, monday, monthGrid, monthLabel, safeLink,
  shift, shortDate, today, validDay} from './model.js';

const paths = {
  home: '<path d="m3 10 9-7 9 7v10H3zM9 20v-7h6v7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18M8 14h2M14 14h2M8 17h2"/>',
  subjects: '<path d="m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  archive: '<rect x="3" y="3" width="18" height="5" rx="1"/><path d="M5 8v12h14V8M10 12h4"/>',
  notes: '<path d="M4 19V5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0 0 4h14M8 7h8M8 11h6"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
  upvote: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  downvote: '<path d="M12 5v14m-6-6 6 6 6-6"/>',
  comment: '<path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.7-3.1a7.5 7.5 0 1 1 13.3-4.4Z"/>',
  send: '<path d="M12 19V5m-5 5 5-5 5 5"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  left: '<path d="m15 6-6 6 6 6"/>', right: '<path d="m9 6 6 6-6 6"/>', down: '<path d="m6 9 6 6 6-6"/>',
  history: '<path d="M3 12a9 9 0 1 1 3 7M3 4v8h8M12 8v5l3 2"/>',
  check: '<path d="m4 12 5 5 11-11"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',
  filter: '<path d="M4 7h16M7 12h10m-7 5h4"/>',
  settings: '<path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1m-8.6 8.6-2.1 2.1"/><circle cx="12" cy="12" r="5"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4.5 2.6C12 12.4 12 13 12 14m0 3h.01"/>',
  paperclip: '<path d="m9 13 5.8-5.8a2.1 2.1 0 0 1 3 3l-7.5 7.5a4 4 0 0 1-5.7-5.7l8-8a5.8 5.8 0 0 1 8.2 8.2l-8 8"/>',
  camera: '<path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  download: '<path d="M12 4v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  link: '<path d="M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-5.7-5.7L12 5.6m2 5.4a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 5.7 5.7l1.3-1.3"/>',
  external: '<path d="M13 5h6v6m0-6-9 9m7-1v6H5V7h6"/>',
  edit: '<path d="m14 5 5 5M4 20l5-1L21 7l-4-4L5 15z"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3m4 0-1 14H6L5 6m5 4v6m4-6v6"/>',
  alert: '<path d="M12 3 2 21h20zM12 9v5m0 3h.01"/>',
  inbox: '<path d="M3 13 6 5h12l3 8v6H3zm0 0h6l1 3h4l1-3h6"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  refresh: '<path d="M20 11a9 9 0 1 0-2 7m2-14v7h-7"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  star: '<path d="m12 3 2.8 5.8 6.4.9-4.6 4.5 1.1 6.4-5.7-3-5.7 3 1.1-6.4-4.6-4.5 6.4-.9z"/>',
};

export const icon = (name) => '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + (paths[name] || '') + '</svg>';
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) =>
  ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const data = (key, value) => value === undefined ? '' : ' data-' + key + '="' + esc(value) + '"';
const control = (label) => label ? ' aria-label="' + esc(label) + '"' : '';

export function button(text, {action, go, value, id, key, glyph, style = 'quiet', label, extra = ''} = {}) {
  return '<button type="button" class="' + style + '"' + data('action', action) + data('go', go) + data('value', value) +
    data('id', id) + data('key', key) + control(label) + extra + '>' + (glyph ? icon(glyph) : '') + esc(text) + '</button>';
}

export function options(items, selected, empty) {
  const pair = Array.isArray(items) ? items.map((item) => [item, cap(item)]) : Object.entries(items);
  return (empty ? '<option value="">' + esc(empty) + '</option>' : '') + pair.map(([value, name]) =>
    '<option value="' + esc(value) + '"' + (value === selected ? ' selected' : '') + '>' + esc(name) + '</option>').join('');
}

export const VIEWS = {
  home: 'Zadania', calendar: 'Kalendarz', agenda: 'Kalendarz', subjects: 'Przedmioty', subject: 'Przedmiot',
  changes: 'Ostatnie zmiany', archive: 'Archiwum', search: 'Szukaj', entry: 'Wpis',
};

export function routeLink(board, route) {
  const url = new URL(location.pathname, location.origin);
  if (board === 'demo') url.searchParams.set('demo', '1');
  if (route.view !== 'home') url.searchParams.set('view', route.view);
  for (const [field, param] of [['id', 'entry'], ['date', 'date'], ['subject', 'subject'], ['tab', 'tab']]) {
    if (route[field]) url.searchParams.set(param, route[field]);
  }
  if (route.reply) url.searchParams.set('comments','1');
  return url.href;
}

export function nav(state) {
  const current = ({agenda: 'calendar', subject: 'subjects'})[state.route.view] ?? state.route.view;
  const active = (view) => view === current || (view === 'more' && ['archive','changes'].includes(current)) ? ' aria-current="page"' : '';
  const items = [['home','home'],['calendar','calendar'],['subjects','subjects'],['more','more']];
  const desktop = items.map(([view,glyph]) => button(view === 'more' ? 'Więcej' : VIEWS[view],
    {go:view === 'more' ? undefined : view, action:view === 'more' ? view : undefined, glyph,
      style:'desktop-link',key:'desktop-' + view,extra:active(view)+(view === 'more' ? ' aria-haspopup="dialog"' : '')})).join('');
  const mobile = '<div class="mobile-dock glass">' + items.map(([view,glyph]) => {
    return '<button type="button" class="mobile-link"' + data(view === 'more' ? 'action' : 'go',view) +
      data('key','nav-' + view) + active(view) + (view === 'more' ? ' aria-haspopup="dialog"' : '') +
      '><span class="nav-glyph">' + icon(glyph) + '</span>' + esc(view === 'more' ? 'Więcej' : VIEWS[view]) + '</button>';
  }).join('') + '</div>' + button('', {action:'add',glyph:'plus',style:'primary mobile-add glass',key:'nav-add',
    label:'Dodaj wpis',extra:state.board ? '' : ' disabled'});
  return {desktop, mobile};
}

export function heading(state) {
  const {route, entry} = state;
  const type = route.view;
  const day = today();
  const title = type === 'subject' ? cap(route.subject) : type === 'entry' ? entry?.title || 'Wpis' : VIEWS[type];
  const sub = type === 'home' ? dayLabel(day) : type === 'entry' && entry ?
    [cap(entry.subject) || entry.legacy_subject, entry.kind === 'other' ? '' : ACTIVITY[entry.kind]].filter(Boolean).join(' · ') : '';
  let action = '';
  if (type === 'entry' && entry) action = button('', {action:'entry-menu', id:entry.id, glyph:'more',
    style:'icon-button', label:'Opcje wpisu ' + entry.title, key:'detail-menu', extra:' aria-haspopup="dialog"'});
  if (type === 'subject') action = button('Ulubiony',
    {action: 'favorite', value: route.subject, glyph: 'star', style: 'chip', key: 'favorite', extra:
      ' aria-pressed="' + state.prefs.favorites.includes(route.subject) + '"'});
  if (type === 'home' && state.repo?.demo) action = '<span class="demo-label" title="Wpisy zapisywane lokalnie">Demo</span>';
  return '<div class="page-heading' + (type === 'entry' ? ' detail-heading' : '') + '"><div>' +
    (sub ? '<p class="eyebrow">' + esc(sub) + '</p>' : '') +
    '<h1 id="page-title">' + esc(title) + '</h1></div>' + action + '</div>';
}

function filterField(label, name, elements, selected, empty) {
  return '<label class="field"><span>' + esc(label) + '</span><select name="' + name + '">' +
    options(elements, selected, empty) + '</select></label>';
}

const SCOPE = {all:'Wszystkie', today:'Dzisiaj', tomorrow:'Jutro', week:'Do końca tygodnia', unknown:'Bez terminu'};

export function filters(state) {
  const {route, filter, filterOpen} = state;
  const page = route.view;
  if (page === 'subjects') {
    return '<div class="tool-line"><label class="search-field"><span class="sr-only">Szukaj przedmiotu</span>' +
      icon('search') + '<input id="subject-query" type="search" placeholder="Szukaj przedmiotu" value="' + esc(state.subjectQuery) + '"></label>' +
      button(state.allSubjects ? 'Tylko aktywne' : 'Wszystkie przedmioty', {action:'subjects-all', key:'all-subjects',
        extra:' aria-pressed="' + state.allSubjects + '"'}) + '</div>';
  }
  if (page === 'changes' || page === 'entry') return '';
  if (page === 'calendar' || page === 'agenda') {
    return '<div class="tool-line"><div class="view-tabs" aria-label="Widok kalendarza">' +
      button('Miesiąc', {go:'calendar', value:route.date, style:'chip', key:'tab-calendar', extra:' aria-pressed="' + (page === 'calendar') + '"'}) +
      button('Agenda', {go:'agenda', value:route.date, style:'chip', key:'tab-agenda', extra:' aria-pressed="' + (page === 'agenda') + '"'}) +
      '</div><div class="actions">' + button('Dzisiaj', {action:'calendar-today', style:'text-button', key:'today-calendar'}) +
      button('', {action:'calendar-export', glyph:'download', style:'icon-button', label:'Eksportuj terminy do kalendarza'}) + '</div></div>';
  }
  const active = ['subject','kind','certainty','from','hideDone'].filter((key) => filter[key]);
  const search = page === 'search' ? '<label class="search-field" for="entry-search">' + icon('search') +
    '<span class="sr-only">Szukaj we wszystkich wpisach</span><input id="entry-search" type="search" maxlength="160" placeholder="Przedmiot, temat lub słowo z notatki" value="' +
    esc(filter.q) + '" autocomplete="off"></label>' : '';
  let tabs = '';
  if (page === 'home') {
    tabs = '<div class="view-tabs segmented" aria-label="Zakres zadań">' + ['all','today','tomorrow'].map((value) =>
      button(SCOPE[value], {action:'scope', value, key:'scope-' + value, style:'chip', extra:' aria-pressed="' + (filter.scope === value) + '"'})).join('') + '</div>';
  }
  if (page === 'archive') {
    tabs = '<div class="view-tabs" aria-label="Widok archiwum">' + [['archive','Minione'],['deleted','Kosz']]
      .map(([value,label]) =>
        button(label, {go:'archive', value, style:'chip', key:'tab-' + value, extra:' aria-pressed="' + ((route.tab || 'archive') === value) + '"'})).join('') + '</div>';
  }
  const badges = [...active, ...(page === 'home' && ['week','unknown'].includes(filter.scope) ? ['scope'] : [])].map((key) => {
    const label = {subject:cap(filter.subject), kind:ACTIVITY[filter.kind], certainty:CONFIDENCE[filter.certainty],
      from:shortDate(filter.from) + (filter.to ? ' – ' + shortDate(filter.to) : ''),
      hideDone:'Tylko do zrobienia', scope:SCOPE[filter.scope]}[key];
    return button(label, {action:'clear-filter', value:key, glyph:'close', style:'chip', key:'filter-' + key,
      label:'Usuń filtr ' + label});
  });
  const open = '<div class="tool-line">' + tabs + button('Filtry',
    {action:'filter-toggle', glyph:'filter', key:'filter-toggle', label:active.length ? 'Filtry (' + active.length + ' aktywne)' : '',
      extra:' aria-expanded="' + filterOpen + '" aria-controls="filters-fields"'}) + '</div>';
  const filterForm = '<form id="filters-fields" class="filter-form"' + (filterOpen ? '' : ' hidden') + '><div class="filter-row">' +
    (page === 'subject' ? '' : filterField('Przedmiot','subject',SUBJECTS,filter.subject,'Wszystkie')) +
    filterField('Aktywność','kind',ACTIVITY,filter.kind,'Wszystkie') +
    filterField('Pewność','certainty',CONFIDENCE,filter.certainty,'Wszystkie') +
    (page === 'home' ? filterField('Zakres','scope',SCOPE,filter.scope) : '') +
    '</div><div class="filter-row"><label class="field">Od <input name="from" type="date" min="1900-01-01" max="9998-12-31" value="' + esc(filter.from) +
    '"></label><label class="field">Do <input name="to" type="date" min="1900-01-01" max="9998-12-31" value="' + esc(filter.to) +
    '"></label></div><div class="actions"><label class="check-line"><input type="checkbox" name="hideDone"' +
    (filter.hideDone ? ' checked' : '') + '> Ukryj moje zrobione</label><button class="primary" type="submit">Pokaż</button></div></form>';
  return search + open + (badges.length ? '<div class="filter-chips">' + badges.join('') +
    button('Wyczyść filtry', {action:'clear-filters', style:'text-button', key:'clear-filters'}) + '</div>' : '') + filterForm;
}

const EMPTY = {
  home: ['Plan jest pusty', 'Pierwszy wpis pojawi się tutaj.'],
  filtered: ['Brak pasujących wpisów', 'Zmień lub wyczyść filtry, żeby zobaczyć więcej.'],
  today: ['Brak wpisów na dziś', 'Sprawdź, co jest zaplanowane na później.'],
  tomorrow: ['Brak wpisów na jutro', 'Sprawdź, co jest zaplanowane na później.'],
  archive: ['Archiwum jest puste', 'Tu znajdziesz minione wpisy oraz odwołane wydarzenia.'],
  deleted: ['Kosz jest pusty', 'Usunięte przez klasę wpisy pojawią się tutaj.'],
  day: ['Brak wpisów tego dnia', 'Wybierz inny dzień lub dodaj wpis do planu.'],
  changes: ['Brak zmian', 'Nowe i zmienione wpisy pojawią się tutaj.'],
};

export function empty(title, note, action = '') {
  return '<div class="empty">' + icon('inbox') + '<h2>' + esc(title) + '</h2><p>' + esc(note) + '</p>' + action + '</div>';
}

const fallback = (code, action) => empty(...EMPTY[code], action);
const add = () => button('Dodaj wpis', {action:'add', glyph:'plus', style:'primary'});

function entryAnchor(state, entry, label = entry.title) {
  return '<a href="' + esc(routeLink(state.board.id, {view:'entry', id: entry.id})) +
    '" data-go="entry" data-id="' + esc(entry.id) + '" data-key="entry-' + esc(entry.id) + '">' + esc(label) + '</a>';
}

function commentsLabel(n) {
  return n === 1 ? 'komentarz' : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? 'komentarze' : 'komentarzy';
}

function discussionLink(state, entry) {
  const count = Number(entry.comment_count) || 0;
  const label = count ? count + ' ' + commentsLabel(count) : 'Komentarze';
  return '<a class="comment-link" href="' + esc(routeLink(state.board.id,{view:'entry',id:entry.id,reply:true})) +
    '" data-go="entry" data-id="' + esc(entry.id) + '" data-jump="comments" data-key="comments-' + esc(entry.id) + '"' +
    control(label + ' · ' + entry.title) + '>' + icon('comment') +
    '<span>' + (count ? count + ' <span class="comment-label">' + commentsLabel(count) + '</span>' : label) +
    '</span></a>';
}

function votes(entry, busy) {
  const up = Number(entry.upvotes) || 0;
  const down = Number(entry.downvotes) || 0;
  const score = up-down;
  const vote = (value, label, glyph, count) => button('', {action:'vote', id:entry.id, value, glyph,
    style:'vote-button', key:'vote-' + value + '-' + entry.id, label:label + ' (' + count + ') · ' + entry.title,
    extra:' aria-pressed="' + (entry.my_vote === value) + '"'});
  return '<div class="vote-bar" role="group" aria-label="Głosy" aria-busy="' + busy + '" title="' + up + ' za, ' + down + ' przeciw">' +
    vote(1,'Głos za','upvote',up) + '<span class="vote-score" aria-label="Wynik ' + score + '">' + score + '</span>' +
    vote(-1,'Głos przeciw','downvote',down) + '</div>';
}

export function entryMeta(entry, done, group, detail = false) {
  const date = dateText(entry);
  const approximate = entry.date_mode === 'week';
  const redundantDay = !detail && ['today','tomorrow'].includes(group) && entry.date_mode === 'exact' && date.startsWith(GROUP_LABEL[group]);
  const showConfidence = entry.certainty !== 'confirmed' && (entry.certainty === 'likely' || entry.date_mode !== 'unknown');
  return '<div class="entry-meta">' +
    (date && !redundantDay ? '<span class="' + (group === 'overdue' ? 'overdue' : approximate ? 'approx' : '') + '">' + icon('calendar') +
      esc((approximate ? 'Około ' : detail && entry.due_start ? 'Termin ' : '') + date) + '</span>' : '') +
    (entry.event_on ? '<span>' + icon('clock') + ' ' + esc((canComplete(entry) ? 'Wydarzenie ' : '') +
      fullDate(entry.event_on) + (entry.event_time ? ' · ' + entry.event_time.slice(0,5) : '')) + '</span>' : '') +
    (showConfidence ? '<span class="approx">' + esc(CONFIDENCE[entry.certainty]) + '</span>' : '') +
    (entry.status === 'cancelled' ? '<span class="cancelled">Odwołany</span>' : '') +
    (entry.deleted ? '<span class="cancelled">W koszu</span>' : '') +
    (done ? '<span>Zrobione u mnie</span>' : '') +
    (entry.pending ? '<span class="pending">' + icon('clock') + esc(entry.pending === 'review' ? 'Do sprawdzenia' : 'Czeka na wysłanie') + '</span>' : '') +
    '</div>';
}

export function contentOf(entry, action = 'asset', done = null) {
  const notes = entry.description ? '<p class="entry-note">' + detailsParts(entry.description).map(({text,url,tail}) => url ?
    '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(text) + '</a>' + esc(tail) :
    esc(text) + esc(tail)).join('') + '</p>' : '';
  const link = safeLink(entry.url);
  const stages = done && canComplete(entry) && !entry.deleted && entry.checkpoints?.length ? '<ul class="checkpoint-list">' + entry.checkpoints.map((text) => {
    const key = entry.id + ':stage:' + text;
    return '<li><label class="check-line"><input type="checkbox" data-done="' + esc(key) +
      '" data-key="done-' + esc(key) + '"' + (done.has(key) ? ' checked' : '') + '><span>' + esc(text) +
      '<span class="sr-only"> · wykonane u mnie</span></span></label></li>';
  }).join('') + '</ul>' : '';
  return notes + stages + (link ? '<a class="entry-material" href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">' +
    icon('external') + ' Otwórz materiał</a>' : '') +
    (entry.attachments.length ? '<div class="attachment-list">' + entry.attachments.map((file, index) =>
      button(file.caption || file.name || 'Załącznik ' + (index + 1), {action, id:entry.id, value:index, glyph:'paperclip',
        style:'quiet attachment-button', label:'Otwórz załącznik ' + (file.caption || file.name || index + 1)})).join('') + '</div>' : '');
}

function doneButton(entry, done) {
  return '<label class="done-box"><span class="sr-only">Zrobione u mnie · ' + esc(entry.title) + '</span>' +
    '<input type="checkbox" data-done="' + esc(entry.id) + '" data-key="done-' + esc(entry.id) + '"' + (done ? ' checked' : '') +
    '><span class="done-glyph" aria-hidden="true">' + icon('check') + '</span></label>';
}

function card(state, entry, group) {
  const check = canComplete(entry) && entry.status !== 'cancelled' && !entry.deleted;
  const done = check && state.done.has(entry.id);
  const note = entry.description?.trim().replace(/\s+/g,' ');
  const meta = entryMeta(entry, done, group);
  const footer = !entry.deleted && !entry.pending ? '<footer class="entry-footer">' + votes(entry,state.voting.has(entry.id)) + discussionLink(state,entry) +
    (entry.attachments.length ? '<span class="file-count" title="Załączniki">' + icon('paperclip') + entry.attachments.length +
      '<span class="sr-only"> · załączniki</span></span>' : '') + '</footer>' : '';
  return '<article class="entry-card" data-card="' + esc(entry.id) + '" data-done="' + done + '">' +
    (check ? doneButton(entry, done) : '<span class="entry-glyph' + (isAssessment(entry.kind) ? ' assessment' : '') +
      '" aria-hidden="true">' + icon(isAssessment(entry.kind) ? 'calendar' : 'notes') + '</span>') +
    '<div class="entry-core"><div class="entry-copy"><p class="subject-line">' +
    esc(cap(entry.subject) || entry.legacy_subject || 'Starszy wpis') + (entry.kind === 'other' ? '' :
      ' <span class="kind' + (isAssessment(entry.kind) ? ' assessment' : '') + '">· ' + esc(ACTIVITY[entry.kind]) + '</span>') +
    '</p><h3 class="entry-title">' + entryAnchor(state, entry) + '</h3>' + meta +
    (note ? '<p class="entry-snippet">' + esc(note) + '</p>' : '') + footer + '</div></div>' +
    button('', {action:'entry-menu', id:entry.id, glyph:'more', style:'icon-button entry-menu', key:'menu-' + entry.id,
      label:'Opcje wpisu ' + entry.title, extra:' aria-haspopup="dialog"'}) + '</article>';
}

function section(state, title, list, group, sub = '') {
  if (!list.length) return '';
  const open = list.filter((entry) => canComplete(entry) && entry.status !== 'cancelled' && !entry.deleted && !state.done.has(entry.id)).length;
  return '<section class="entry-group"' + data('group', group) + '><div class="group-head"><h2>' + esc(title) +
    (sub ? '<small>' + esc(sub) + '</small>' : '') + '</h2><span class="group-count">' +
    (open ? open + ' do zrobienia' : list.length + ' ' + countLabel(list.length)) + '</span></div><div class="entry-list">' +
    list.map((entry) => card(state, entry, group)).join('') + '</div></section>';
}

export function countLabel(n) {
  return n === 1 ? 'wpis' : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? 'wpisy' : 'wpisów';
}

export function scopeMatches(entry, scope, day) {
  if (scope === 'today') return dateMatches(entry, day);
  if (scope === 'tomorrow') return dateMatches(entry, shift(day, 1));
  if (scope === 'week') return dateMatches(entry, day, shift(monday(day), 6));
  if (scope === 'unknown') return entry.date_mode === 'unknown' && !entry.event_on;
  return true;
}

function loadMore(state) {
  return state.more ? '<div class="list-end">' + button('Pokaż więcej', {action:'load-more', key:'load-more'}) + '</div>' : '';
}

function list(state) {
  const day = today();
  const {route, filter} = state;
  const visible = state.rows.filter((entry) => (!filter.hideDone || !canComplete(entry) || !state.done.has(entry.id)) &&
    (route.view !== 'home' || scopeMatches(entry, filter.scope, day)));
  if (route.view === 'archive') {
    const tab = route.tab === 'deleted' ? 'deleted' : 'archive';
    const text = tab === 'deleted' ? 'Wpis możesz przywrócić z jego menu.' :
      'Minione terminy, wydarzenia i odwołane wpisy.';
    return '<p class="result-note">' + text + '</p>' + (visible.length ?
      section(state, tab === 'deleted' ? 'W koszu' : 'Minione', visible) : fallback(tab)) + loadMore(state);
  }
  if (route.view === 'search') {
    const message = filter.q ? 'Znaleziono ' + visible.length + ' ' + countLabel(visible.length) + (state.more ? ' na tej liście' : '') :
      'Szukaj także w minionych wpisach, np. „polski strona 126”.';
    return '<p class="result-note" role="status">' + esc(message) + '</p>' +
      (visible.length ? section(state, 'Wyniki', visible) : fallback('filtered',
        button('Wyczyść wyszukiwanie', {action:'clear-search', style:'text-button'}))) + loadMore(state);
  }
  if (route.view === 'subject') {
    return '<p class="result-note"><a href="' + esc(routeLink(state.board.id,{view:'subjects'})) +
      '" data-go="subjects">Wszystkie przedmioty</a></p>' +
      (visible.length ? section(state, 'Wpisy przedmiotu', visible) : fallback('home', add())) + loadMore(state);
  }
  if (!visible.length) {
    const filtered = filter.subject || filter.kind || filter.certainty || filter.from || filter.hideDone;
    return fallback(filtered ? 'filtered' : EMPTY[filter.scope] ? filter.scope : 'home', filtered
      ? button('Wyczyść filtry', {action:'clear-filters', style:'text-button'})
      : filter.scope !== 'all' ? button('Wszystkie zadania', {action:'scope', value:'all'})
        : add()) + loadMore(state);
  }
  return arrange(visible, day, state.done).map(([group, entries]) =>
    section(state, GROUP_LABEL[group], entries, group, group === 'today' ? shortDate(day) :
      group === 'tomorrow' ? shortDate(shift(day, 1)) : '')).join('') + loadMore(state);
}

function calendar(state) {
  const date = state.route.date || today();
  const isAgenda = state.route.view === 'agenda';
  const month = date.slice(0,7);
  const day = today();
  const rows = state.rows.filter((entry) => !entry.deleted);
  const gridDays = monthGrid(month);
  const pretty = (date) => state.dateMore ? dayLabel(date) + ' (część wpisów)' : dayLabel(date);
  const range = (d) => rows.filter((entry) => isDateRange(entry.date_mode) && entry.due_start<=d && entry.due_end>=d && entry.event_on!==d);
  const exact = (d) => rows.filter((entry) => entry.event_on === d || (entry.date_mode === 'exact' && entry.due_start === d));
  let header;
  if (isAgenda) {
    const week = monday(date);
    header = '<div class="calendar-bar">' +
      button('', {action:'calendar-shift', value:'-1', glyph:'left', style:'icon-button', label:'Poprzedni tydzień', key:'calendar-prev'}) +
      '<h2>' + esc(shortDate(week) + ' – ' + shortDate(shift(week,6))) + '</h2>' +
      button('', {action:'calendar-shift', value:'1', glyph:'right', style:'icon-button', label:'Następny tydzień', key:'calendar-next'}) +
      '</div>';
    const agendaRows = Array.from({length:7}, (_, i) => shift(week,i)).map((date) =>
      section(state, pretty(date), exact(date), date === day ? 'today' : undefined)).join('');
    const ranges = rows.filter((entry) => isDateRange(entry.date_mode) && entry.due_start<=shift(week,6) && entry.due_end>=week);
    return '<div class="calendar-card">' + header + '</div>' + agendaRows +
      section(state, 'Zakresy dat w tym tygodniu', ranges) +
      (!agendaRows && !ranges.length ? fallback('day') : '') + loadMore(state);
  }
  header = '<div class="calendar-bar">' +
    button('', {action:'calendar-shift', value:'-1', glyph:'left', style:'icon-button', label:'Poprzedni miesiąc', key:'calendar-prev'}) +
    '<h2>' + esc(monthLabel(month)) + '</h2>' +
    button('', {action:'calendar-shift', value:'1', glyph:'right', style:'icon-button', label:'Następny miesiąc', key:'calendar-next'}) + '</div>';
  const weekdays = WEEK_SHORT.map((name,i) => '<span class="weekday" aria-label="' + WEEKDAYS[i] + '">' + name + '</span>').join('');
  const cell = (dateValue) => {
    const count = exact(dateValue).length;
    const spans = range(dateValue).length;
    const text = dayLabel(dateValue) + ', ' + count + ' ' + countLabel(count) + (spans ? ', ' + spans + ' z zakresem dat' : '');
    return '<button type="button" class="calendar-day' + (dateValue.slice(0,7) !== month ? ' outside' : '') +
      '" data-action="pick-date" data-value="' + dateValue + '" data-key="day-' + dateValue +
      '" tabindex="' + (dateValue === date ? '0' : '-1') + '" aria-pressed="' + (dateValue === date) +
      '"' + (dateValue === day ? ' aria-current="date"' : '') + control(text) + '><span>' + Number(dateValue.slice(8)) + '</span>' +
      (count ? '<span class="calendar-amount" aria-hidden="true">' + count + '</span>' : '') +
      (spans ? '<span class="calendar-range" aria-hidden="true">↔ ' + spans + '</span>' : '') + '</button>';
  };
  const actions = '<div class="actions">' +
    button('Dodaj na ten dzień', {action:'add', glyph:'plus', style:'text-button', value:date}) +
    button('', {action:'copy-day', value:date, glyph:'link', style:'icon-button', label:'Skopiuj odnośnik do dnia'}) + '</div>';
  return '<div class="calendar-card">' + header + '<div class="calendar-grid">' + weekdays + gridDays.map(cell).join('') +
    '</div><p class="calendar-legend">↔ Wpisy z zakresem dat</p></div>' +
    '<div class="tool-line">' + actions + '</div>' + section(state, pretty(date), exact(date), date === day ? 'today' : undefined) +
    section(state, 'Zakresy obejmujące ten dzień', range(date)) +
    (!exact(date).length && !range(date).length ? fallback('day') : '') + loadMore(state);
}

function subjectTiles(state) {
  const query = fold(state.subjectQuery);
  const active = new Set(state.rows.map((entry) => entry.subject));
  const shown = SUBJECTS.filter((subject) => (state.allSubjects || query || active.size === 0 || active.has(subject) ||
    state.prefs.favorites.includes(subject)) && (!query || fold(subject).includes(query)));
  shown.sort((a,b) => Number(state.prefs.favorites.includes(b)) - Number(state.prefs.favorites.includes(a)));
  return shown.length ? '<div class="tiles">' + shown.map((subject) => {
    const count = state.rows.filter((entry) => entry.subject === subject).length;
    return '<button type="button" class="subject-tile"' + data('go','subject') + data('value',subject) + '>' +
      icon(state.prefs.favorites.includes(subject) ? 'star' : 'notes') + '<strong>' + esc(cap(subject)) + '</strong>' +
      '<span class="tile-note">' + (count ? count + (state.more ? '+' : '') + ' ' + countLabel(count) : 'Zobacz wpisy') + '</span></button>';
  }).join('') + '</div>' + loadMore(state) : empty('Brak takiego przedmiotu','Spróbuj wpisać fragment nazwy.');
}

function activity(state) {
  return state.changes.length ?
    '<div class="tool-line digest">' + button('Podsumowanie ostatnich 7 dni', {action:'digest', glyph:'history'}) + '</div>' +
    '<ol class="activity-list">' + state.changes.map((row) => '<li><div><strong>' +
      entryAnchor(state,{id:row.assignment_id,title:row.title}) + '</strong><small>' +
      esc([cap(row.subject), dateStamp(row.changed_at)].filter(Boolean).join(' · ')) +
      '</small></div><span class="muted">' + esc(CHANGE[row.code] || 'Zmieniono') + '</span></li>').join('') + '</ol>' +
    loadMore(state) : fallback('changes');
}

function detail(state) {
  const entry = state.entry;
  if (!entry) return empty('Wpis jest niedostępny', 'Sprawdź odnośnik do wpisu.');
  const check = canComplete(entry) && !entry.deleted && entry.status !== 'cancelled';
  const done = check && state.done.has(entry.id);
  return '<article class="entry-detail-page" aria-labelledby="page-title">' + entryMeta(entry,false,undefined,true) +
    contentOf(entry,'asset',state.done) +
    (entry.legacy_subject && entry.subject && fold(entry.legacy_subject) !== fold(entry.subject) ?
      '<p class="muted">Dawny przedmiot: ' + esc(entry.legacy_subject) + '</p>' : '') +
    (check ? '<div class="actions entry-completion">' + doneButton(entry,done) +
      '<span>Zrobione u mnie</span></div>' : '') +
    '<div class="actions detail-actions">' + (!entry.deleted && !entry.pending ? votes(entry,state.voting.has(entry.id)) : '') +
    '<div class="actions detail-tools">' +
    button('',{action:'copy-entry',id:entry.id,glyph:'link',style:'icon-button',label:'Skopiuj odnośnik do wpisu',
      extra:' title="Kopiuj odnośnik"'}) +
    (validDay(entry.due_start) || validDay(entry.event_on) ? button('',{action:'export-entry',id:entry.id,glyph:'download',
      style:'icon-button',label:'Dodaj do kalendarza',extra:' title="Do kalendarza"'}) : '') + '</div></div></article>';
}

export function results(state) {
  if (!state.board || !state.loaded) return state.error ?
    empty('Tablica jest niedostępna', 'Sprawdź połączenie lub otwórz tryb demonstracyjny.',
      '<div class="actions">' + button('Spróbuj ponownie',{action:'reload',glyph:'refresh'}) +
      '<a class="quiet" href="' + esc(routeLink('demo',{view:'home'})) + '">Otwórz demo</a></div>') :
    '<p class="initial-loading" role="status">Wczytywanie planu…</p>';
  switch (state.route.view) {
    case 'calendar': case 'agenda': return calendar(state);
    case 'subjects': return subjectTiles(state);
    case 'changes': return activity(state);
    case 'entry': return detail(state);
    default: return list(state);
  }
}

export function commentList(thread) {
  const comments = thread.rows;
  if (!comments.length) {
    if (thread.loading) return '<p class="comment-empty" role="status">Wczytywanie komentarzy…</p>';
    if (thread.error) return '<p class="comment-empty">' + esc(thread.error) + '</p>';
    return '<p class="comment-empty">Brak komentarzy.</p>';
  }
  return '<ul class="comment-list">' + comments.map((comment) =>
    '<li><div class="comment-head"><strong>Anonim</strong><time datetime="' + esc(comment.created_at) + '">' + esc(dateStamp(comment.created_at)) +
    '</time>' + button('', {action:'remove-comment',id:comment.id,glyph:'trash',style:'icon-button comment-delete',
      key:'remove-comment-' + comment.id,label:'Usuń komentarz z ' + dateStamp(comment.created_at)}) + '</div><p>' + esc(comment.body) +
    '</p></li>').join('') + '</ul>' + (thread.more ? '<div class="list-end">' +
    button('Pokaż starsze komentarze',{action:'comments-more',key:'comments-more'}) + '</div>' : '');
}
