import {ACTIVITY, CHANGE, CONFIDENCE, ROLES, SUBJECTS, WEEKDAYS, calendarFile, cap, dateStamp, dateText, editRole,
  id, normalizeEntry, shift, today, validDay, weekday} from './model.js';
import {explain, store} from './data.js';
import {button, empty, entryMeta, esc, icon, options, routeLink} from './views.js';
import {outboxKey} from './editor.js';

const $ = (name) => document.getElementById(name);
const panel = () => $('panel');
const body = () => $('panel-body');
const actionBar = (html) => '<div class="actions">' + html + '</div>';
const field = (label, input) => '<label class="field"><span>' + esc(label) + '</span>' + input + '</label>';
const link = (url, label) => '<a href="' + esc(url) + '">' + esc(label) + '</a>';

export async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return; } catch { /* The focused-dialog fallback also works in local previews. */ }
  }
  const input = document.createElement('textarea');
  input.value = text;
  input.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
  const prior = document.activeElement;
  ([...document.querySelectorAll('dialog[open]')].at(-1) || document.body).append(input);
  input.select();
  const ok = document.execCommand('copy');
  input.remove();
  prior?.focus?.({preventScroll:true});
  if (!ok) throw new Error('Zaznacz i skopiuj odnośnik ręcznie.');
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = Object.assign(document.createElement('a'), {href:url, download:name});
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function inviteToken(text) {
  const raw = String(text || '').trim();
  if (/^[0-9a-f]{64}$/i.test(raw)) return raw.toLowerCase();
  try {
    const url = new URL(raw, location.href);
    const hash = new URLSearchParams(url.hash.slice(1));
    const value = hash.get('invite');
    return /^[0-9a-f]{64}$/i.test(value ?? '') ? value.toLowerCase() : '';
  } catch { return ''; }
}

function inviteURL(token) {
  const url = new URL(location.pathname, location.origin);
  url.hash = 'invite=' + token;
  return url.href;
}

function pendingLabel(job) { return job.state === 'review' ? 'Wymaga sprawdzenia' : 'Czeka na połączenie'; }

export class Panels {
  #ui;
  #current = null;
  #asset = null;

  constructor(ui) {
    this.#ui = ui;
    panel().addEventListener('cancel', (event) => { event.preventDefault(); this.close(); });
    panel().addEventListener('submit', (event) => {
      event.preventDefault();
      this.#submit(event.target).catch((error) => this.note(explain(error)));
    });
    $('asset-dialog').addEventListener('cancel', (event) => { event.preventDefault(); this.closeAsset(); });
    $('asset-dialog').addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        this.stepAsset(event.key === 'ArrowLeft' ? -1 : 1);
      }
    });
  }

  get openNow() { return panel().open || $('asset-dialog').open; }
  #alive(current) { return this.#current === current && current.scope === this.#ui.scope(); }

  #show(kind, title, html, trigger) {
    const {state} = this.#ui;
    const current = {
      kind, scope:this.#ui.scope(), repo:state.repo, board:state.board?.id,
      trigger:panel().open ? this.#current?.trigger : trigger || document.activeElement,
    };
    this.#current = current;
    $('panel-title').textContent = title;
    this.note('');
    body().innerHTML = html;
    body().scrollTop = 0;
    if (!panel().open) panel().showModal();
    const focus = body().querySelector('[autofocus]') || panel().querySelector('[data-action="close-panel"]');
    focus?.focus({preventScroll:true});
    return current;
  }

  close(restore = true) {
    const current = this.#current;
    if (!current || current.busy) return;
    this.#current = null;
    panel().close();
    if (restore) this.#ui.restoreFocus(current.trigger);
  }

  note(text) {
    $('panel-note').hidden = !text;
    $('panel-note').textContent = text;
  }

  async #work(action, trigger) {
    const current = this.#current;
    if (!current || current.busy) return;
    current.busy = true;
    trigger && (trigger.disabled = true);
    this.note('');
    try { await action(current); }
    catch (error) { if (this.#alive(current)) this.note(explain(error)); }
    finally {
      current.busy = false;
      if (trigger?.isConnected) trigger.disabled = false;
    }
  }

  more(trigger) {
    this.#show('more','Więcej', '<div class="setting-card">' +
      button('Ostatnie zmiany',{go:'changes',glyph:'history',style:'nav-link'}) +
      button('Archiwum',{go:'archive',glyph:'archive',style:'nav-link'}) +
      button('Plan lekcji',{go:'schedule',glyph:'list',style:'nav-link'}) +
      button('Ustawienia',{action:'settings',glyph:'settings',style:'nav-link'}) +
      button('Pomoc',{action:'help',glyph:'help',style:'nav-link'}) + '</div>',trigger);
  }

  classes(trigger) {
    const {state, shared} = this.#ui;
    const boards = state.boards.filter((board) => board.id !== 'demo');
    const available = [...boards,{id:'demo',name:'Klasa przykładowa',role:'owner'}];
    this.#show('classes','Twoje klasy', '<ul class="panel-list">' + available.map((board) =>
      '<li><div><strong>' + esc(board.name) + '</strong><small>' + esc(board.id === 'demo' ? 'Demo · tylko na tym urządzeniu' : ROLES[board.role]) +
      '</small></div>' + button(board.id === state.board?.id ? 'Otwarta' : 'Otwórz',{action:'switch-board',value:board.id,
        label:'Otwórz klasę ' + board.name,extra:board.id === state.board?.id ? ' disabled' : ''}) + '</li>').join('') + '</ul>' +
      (shared ? '<form class="setting-card" data-form="join"><h3>Dołącz do klasy</h3>' +
        field('Odnośnik z zaproszeniem','<input name="invite" type="text" required autocomplete="off" placeholder="Wklej zaproszenie">') +
        '<button type="submit" class="primary">Dołącz</button></form><details class="advanced"><summary>' + icon('plus') +
        ' Załóż klasę</summary><form class="advanced-body" data-form="new-board">' +
        field('Nazwa klasy','<input name="name" required maxlength="60" placeholder="Np. 2B">') +
        '<p class="field-hint">Dostęp opiekuna zapisze się na tym urządzeniu. Później możesz wygenerować zaproszenie zapasowe.</p>' +
        '<button type="submit" class="primary">Utwórz klasę</button></form></details>' :
        '<p class="muted">Tryb demo jest gotowy. Udostępnianie klas wymaga skonfigurowania Supabase przez opiekuna.</p>'), trigger);
  }

  invitation(token) {
    const available = Boolean(this.#ui.shared);
    this.#show('invite','Zaproszenie do klasy',
      '<p>' + (available ? 'Po dołączeniu plan będzie dostępny na tym urządzeniu. Zaproszenie określa, czy możesz edytować wpisy.' :
        'Ta instalacja nie ma jeszcze połączenia z tablicami klas. Poproś opiekuna o aktualny odnośnik.') + '</p>' +
      actionBar((available ? button('Dołącz do klasy',{action:'accept-invite',style:'primary'}) : '') +
        button('Otwórz demo',{action:'switch-board',value:'demo'}))).token = token;
  }

  help(trigger) {
    this.#show('help','Pomoc', [
      ['Gdzie jest mój wpis?','Szukaj po przedmiocie lub słowach z notatki. Zadania po terminie nadal są w planie, a minione wydarzenia i kosz znajdziesz w Archiwum.'],
      ['Kto ma dostęp?','Wpisy widzą urządzenia dołączone do klasy. Uprawnienie do edycji zależy od zaproszenia. Zrobione i szkice są zapisywane tylko na tym urządzeniu.'],
      ['Słabe połączenie','Wczytane widoki są dostępne po utracie sieci. Nowy wpis może poczekać na wysłanie na tym urządzeniu. Pasek nad planem pokazuje taki zapis.'],
      ['Jak zgłosić problem?','Otwórz opcje wpisu i wybierz Zgłoś opiekunowi. Opiekun może poprawić wpis, odzyskać wcześniejszą treść lub usunąć zbędne dane.'],
    ].map(([title,text]) => '<div><h3>' + esc(title) + '</h3><p class="muted">' + esc(text) + '</p></div>').join('') +
      button('Dodaj do ekranu głównego',{action:'install',glyph:'download'}), trigger);
  }

  installHelp() {
    this.#show('install','Dodaj Homeworker do ekranu',
      '<p>Na iPhonie otwórz stronę w Safari, wybierz Udostępnij, a potem „Do ekranu początkowego”.</p>' +
      '<p>W Chrome lub Edge otwórz menu przeglądarki i wybierz instalację lub dodanie do ekranu głównego.</p>');
  }

  async settings(trigger) {
    const {state} = this.#ui;
    const board = state.board;
    const current = this.#show('settings','Ustawienia',
      '<form class="setting-card" data-form="preferences"><h3>Na tym urządzeniu</h3>' +
      field('Wygląd','<select name="theme">' + options({system:'Jak w systemie',light:'Jasny',dark:'Ciemny'},state.prefs.theme) + '</select>') +
      '<label class="check-line"><input name="compact" type="checkbox"' + (state.prefs.compact ? ' checked' : '') + '> Zwięzła lista na komputerze</label>' +
      '<label class="check-line"><input name="notify" type="checkbox"' + (state.prefs.notify ? ' checked' : '') + '> Przypominaj, gdy otwieram plan</label>' +
      field('Przypomnienie w pliku kalendarza','<select name="alarm">' +
        options({'0':'Bez przypomnienia','30':'30 minut wcześniej','60':'Godzinę wcześniej','1440':'Dzień wcześniej'},String(state.prefs.alarm)) +
        '</select>') +
      '<p class="field-hint">Po zamknięciu aplikacji przypomnienia będą działać przez Twój kalendarz, jeśli zaimportujesz plik z alarmem.</p>' +
      '<button class="primary" type="submit">Zapisz ustawienia</button></form>' +
      (board ? '<div class="setting-card"><h3>' + esc(board.name) + '</h3><p class="muted">' +
        esc(state.repo.demo ? 'Zapis jest lokalny.' : ROLES[board.role] + ' · klasa prywatna') + '</p>' +
        actionBar(button('Kopiuj odnośnik do planu',{action:'copy-board',glyph:'link'}) +
          button('Eksportuj terminy',{action:'calendar-export',glyph:'download'})) + '</div>' : '') +
      (board?.role === 'owner' ? '<div id="owner-tools"><p class="muted">Wczytywanie ustawień klasy…</p></div>' : '') +
      actionBar(button('Dodaj do ekranu głównego',{action:'install',glyph:'download'}) +
        (state.jobs.length ? button('Wpisy do wysłania',{action:'outbox',glyph:'clock'}) : '')), trigger);
    if (board?.role === 'owner') await this.#owner(current);
  }

  async #owner(current) {
    try {
      const state = this.#ui.state;
      const {invites,members,reports,expired,cleanup} = await current.repo.settings(current.board);
      if (!this.#alive(current)) return;
      const target = $('owner-tools');
      if (!target) return;
      const card = (html) => '<div class="setting-card">' + html + '</div>';
      target.innerHTML = card('<form class="panel-body" data-form="class-settings"><h3>Ustawienia klasy</h3>' +
        field('Nazwa','<input name="name" required maxlength="60" value="' + esc(state.board.name) + '">') +
        field('Dni przechowywania w koszu','<input name="retention" type="number" min="30" max="730" required value="' +
          esc(state.board.retention_days) + '">') +
        '<p class="field-hint">Po tym czasie wpisy można trwale usunąć poniżej. Minione wpisy w archiwum pozostają dostępne.</p>' +
        '<button type="submit" class="primary">Zapisz ustawienia klasy</button></form>' +
        actionBar(button('Eksportuj kopię wpisów',{action:'backup-export',glyph:'download'}) +
          (expired > 0 ? button('Opróżnij starszy kosz (' + expired + ')',{action:'purge-expired',glyph:'trash',style:'quiet danger-text'}) : '') +
          (!state.repo.demo ? button(cleanup > 0 ? 'Dokończ usuwanie plików (' + cleanup + ')' : 'Sprawdź zbędne pliki',
            {action:'cleanup',glyph:'trash'}) : '') +
          (!state.repo.demo ? button('Skopiuj identyfikator klasy',{action:'copy-board-id',glyph:'copy'}) : ''))) +
        (!state.repo.demo ? card('<h3>Zaproszenia</h3><p class="muted">Zaproszenia są ważne przez 7 dni. Zapasowe zaproszenie opiekuna można użyć raz na drugim urządzeniu.</p>' +
          '<form class="actions" data-form="invite">' + field('Dostęp','<select name="role">' +
            options({viewer:'Tylko odczyt',editor:'Edycja',owner:'Zapasowy dostęp opiekuna'}, 'editor') + '</select>') +
          '<button class="primary" type="submit">Utwórz odnośnik</button></form><div id="new-invite"></div>' +
          (invites.length ? '<ul class="panel-list">' + invites.map((invite) => '<li><div><strong>' + esc(ROLES[invite.role]) +
            '</strong><small>' + esc(dateStamp(invite.expires_at)) + ' · pozostało ' + Number(invite.remaining) + '</small></div>' +
            button('Wycofaj',{action:'revoke-invite',id:invite.id}) + '</li>').join('') + '</ul>' : '')) +
          card('<h3>Urządzenia klasy</h3><ul class="panel-list">' + members.map((member) =>
            '<li><div><strong>' + esc(member.alias) + '</strong><small>' + esc(member.self ? 'To urządzenie · ' + ROLES[member.role] : ROLES[member.role]) +
            '</small></div>' + (!member.self ? button('Odbierz dostęp',{action:'remove-member',id:member.user_id,value:member.alias}) : '') + '</li>').join('') +
            '</ul>') : '') +
        card('<h3>Zgłoszenia</h3>' + (reports.length ? '<ul class="panel-list">' + reports.map((report) =>
          '<li><div><strong>' + link(routeLink(current.board,{view:'entry',id:report.assignment_id}), report.title) +
          '</strong><p>' + esc(report.reason) + '</p></div>' + actionBar(button('Pokaż',{go:'entry',id:report.assignment_id}) +
          button('Zamknij zgłoszenie',{action:'resolve-report',id:report.id})) + '</li>').join('') + '</ul>' :
          '<p class="muted">Brak otwartych zgłoszeń.</p>'));
    } catch (error) {
      if (this.#alive(current)) {
        const target = $('owner-tools');
        if (target) target.textContent = explain(error);
      }
    }
  }

  outbox(trigger) {
    const {jobs} = this.#ui.state;
    this.#show('outbox','Wpisy do wysłania', jobs.length ?
      '<p>Zapisane na tym urządzeniu. Gotowe wpisy wyślą się po powrocie połączenia.</p><ul class="panel-list">' + jobs.map((job) =>
        '<li><div><strong>' + esc(job.data.title) + '</strong><small>' + esc(pendingLabel(job)) + '</small></div>' +
        actionBar(button('Otwórz szkic',{action:'review-job',id:job.entry}) +
          button('Usuń szkic',{action:'discard-job',id:job.entry,style:'quiet danger-text'})) + '</li>').join('') + '</ul>' +
      button('Spróbuj wysłać',{action:'sync',glyph:'refresh'}) : '<p class="muted">Brak wpisów oczekujących.</p>',trigger);
  }

  entryMenu(entry, trigger) {
    const {state} = this.#ui;
    const write = editRole(state.board.role);
    const item = (name, action, glyph, style='nav-link') => button(name,{action,id:entry.id,glyph,style});
    if (entry.pending) { this.outbox(trigger); return; }
    const html = '<div class="setting-card">' +
      (write && !entry.deleted ? item('Edytuj wpis','edit','edit') + item('Zmień termin','move','calendar') +
        (entry.certainty !== 'confirmed' ? item('Potwierdź informację','confirm-entry','check') : '') +
        item('Duplikuj jako nowy wpis','duplicate','copy') : '') +
      (write ? item('Historia zmian','history','history') : '') +
      item('Skopiuj odnośnik','copy-entry','link') +
      (validDay(entry.due_start) || validDay(entry.event_on) ? item('Dodaj do kalendarza','export-entry','download') : '') +
      (!entry.deleted ? item('Zgłoś opiekunowi','report','flag') : '') +
      (write ? entry.deleted ? item('Przywróć z kosza','untrash','refresh') :
        item('Przenieś do kosza','trash-confirm','trash','nav-link danger-text') : '') +
      (state.board.role === 'owner' && entry.deleted ? item('Usuń trwale','purge-entry','trash','nav-link danger-text') : '') +
      '</div>';
    this.#show('entry-menu',entry.title,html,trigger).entry = entry;
  }

  confirm(title, text, action, label, trigger) {
    const current = this.#show('confirm',title,'<p>' + esc(text) + '</p>' + actionBar(
      button('Anuluj',{action:'close-panel'}) + button(label,{action:'accept-confirm',style:'primary danger-button'})),trigger);
    current.confirm = action;
  }

  async trash(entry, deleted) {
    const {state} = this.#ui;
    const scope = this.#ui.scope();
    const repo = state.repo;
    const board = state.board.id;
    const response = await repo.trash(board,entry,id(),deleted);
    if (response.state !== 'ok') throw new Error('Wpis zmienił się w międzyczasie. Otwórz go ponownie.');
    if (scope !== this.#ui.scope()) return;
    this.#ui.applyEntry(response.entry);
    const updated = normalizeEntry(response.entry);
    this.#ui.say(deleted ? 'Przeniesiono do kosza' : 'Przywrócono wpis', 'Cofnij', async () => {
      if (scope === this.#ui.scope()) await this.trash(updated,!deleted);
    });
    this.#ui.refresh();
  }

  async #purge(entry) {
    const {state} = this.#ui;
    const repo = state.repo;
    const board = state.board.id;
    const scope = this.#ui.scope();
    const result = await repo.purge(board,entry);
    if (result.state !== 'ok') throw new Error('Wpis zmienił się w międzyczasie.');
    let remaining;
    try { remaining = await repo.clean(board); } catch { remaining = 1; }
    if (scope === this.#ui.scope()) {
      await this.#ui.invalidateCache();
      this.#ui.say(remaining ? 'Wpisy usunięto. Pliki czekają na usunięcie w ustawieniach.' :
        result.count ? 'Usunięto trwale' : 'Brak wpisów do usunięcia.');
      this.#ui.refresh(true);
    }
  }

  async history(entry, trigger) {
    const current = this.#show('history','Historia zmian', '<p class="muted">Wczytywanie wersji…</p>',trigger);
    current.entry = entry;
    current.versions = [];
    try {
      const [latest,versions] = await Promise.all([current.repo.entry(current.board,entry.id),current.repo.versions(current.board,entry.id)]);
      if (!this.#alive(current)) return;
      if (!latest) { body().innerHTML = empty('Brak wpisu','Wpis został usunięty.'); return; }
      current.entry = normalizeEntry(latest);
      current.versions = versions.filter((version) => version.assignment_id === entry.id);
      current.more = versions.length === 25;
      this.#drawHistory(current);
    } catch (error) { if (this.#alive(current)) body().textContent = explain(error); }
  }

  #drawHistory(current) {
    const {entry,versions} = current;
    const differences = (prior, next) => {
      const labels = [];
      if (next.subject !== prior.subject) labels.push('Przedmiot');
      if (next.title !== prior.title) labels.push('Tytuł');
      if (next.description !== prior.description || next.url !== prior.url) labels.push('Notatka lub link');
      if (JSON.stringify(next.checkpoints) !== JSON.stringify(prior.checkpoints)) labels.push('Etapy projektu');
      if (dateText(next) !== dateText(prior) || next.event_on !== prior.event_on || next.event_time !== prior.event_time) labels.push('Data');
      if (next.kind !== prior.kind || next.certainty !== prior.certainty || next.actionable !== prior.actionable ||
        next.status !== prior.status || next.deleted !== prior.deleted) labels.push('Stan lub aktywność');
      if (JSON.stringify(next.attachments) !== JSON.stringify(prior.attachments)) labels.push('Załączniki');
      return labels.join(', ');
    };
    body().innerHTML = '<div><strong>' + esc(entry.title) + '</strong><p class="muted">Przywrócenie zmienia treść. Wpis pozostaje w swoim obecnym miejscu.</p></div>' +
      (versions.length ? versions.map((version,i) => {
        const prior = normalizeEntry(version.snapshot);
        const newest = i === 0 ? entry : normalizeEntry(versions[i-1].snapshot);
        const files = prior.attachments.length ? button('Załączniki (' + prior.attachments.length + ')',
          {action:'version-assets',value:version.id,glyph:'paperclip'}) : '';
        const diff = differences(prior,newest);
        return '<article class="version-card"><p class="muted"><small>' +
          esc([dateStamp(version.changed_at),version.actor].filter(Boolean).join(' · ')) +
          '</small></p><h3>' + esc(prior.title) + '</h3>' + entryMeta(prior,false) +
          '<dl><dt>Przedmiot i aktywność</dt><dd>' + esc([cap(prior.subject) || prior.legacy_subject,ACTIVITY[prior.kind]].filter(Boolean).join(' · ')) +
          '</dd>' + (prior.description ? '<dt>Notatka</dt><dd>' + esc(prior.description) + '</dd>' : '') +
          (prior.checkpoints.length ? '<dt>Etapy projektu</dt><dd>' + esc(prior.checkpoints.join('\n')) + '</dd>' : '') +
          (diff ? '<dt>Co się wtedy zmieniło</dt><dd>' + esc(diff) + '</dd>' : '') + '</dl>' +
          actionBar(button('Przywróć treść',{action:'restore-version',value:version.id}) + files) + '</article>';
      }).join('') : '<p class="muted">Brak wcześniejszych wersji.</p>') +
      (current.more ? button('Pokaż starsze',{action:'history-more'}) : '');
  }

  report(entry, trigger) {
    const current = this.#show('report','Zgłoś opiekunowi','<p>' + esc(entry.title) +
      '</p><form class="panel-body" data-form="report">' +
      field('Co trzeba sprawdzić?','<textarea name="reason" rows="3" maxlength="500" required autofocus></textarea>') +
      '<button class="primary" type="submit">Wyślij zgłoszenie</button></form>',trigger);
    current.entry = entry;
  }

  slot(slot, trigger) {
    const value = slot || {id:id(), weekday:weekday(today())+1, start_time:'08:00', end_time:'08:45', place:''};
    const days = Object.fromEntries(WEEKDAYS.map((day,i) => [String(i+1),day]));
    const current = this.#show('slot',slot ? 'Edytuj lekcję' : 'Dodaj lekcję',
      '<form class="panel-body" data-form="slot">' +
      field('Przedmiot','<select name="subject" required autofocus>' + options(SUBJECTS,value.subject,'Wybierz przedmiot') + '</select>') +
      field('Dzień tygodnia','<select name="weekday">' + options(days,String(value.weekday)) + '</select>') +
      '<div class="field-pair">' + field('Od','<input name="start_time" type="time" required value="' + esc(value.start_time.slice(0,5)) + '">') +
      field('Do','<input name="end_time" type="time" required value="' + esc(value.end_time.slice(0,5)) + '">') + '</div>' +
      field('Sala lub miejsce','<input name="place" maxlength="60" value="' + esc(value.place) + '">') +
      actionBar('<button class="primary" type="submit">Zapisz lekcję</button>' +
        (slot ? button('Usuń lekcję',{action:'remove-slot',style:'quiet danger-text'}) : '')) + '</form>',trigger);
    current.slot = value;
  }

  async digest(trigger) {
    const current = this.#show('digest','Ostatnie 7 dni','<p class="muted">Wczytywanie zmian…</p>',trigger);
    const since = shift(today(),-6);
    try {
      const collected = [];
      let before = null;
      for (let page=0; page<5; page++) {
        const changes = await current.repo.changes(current.board,before);
        if (!this.#alive(current)) return;
        collected.push(...changes.filter((row) => row.changed_at.slice(0,10) >= since));
        if (changes.length<30 || changes.at(-1).changed_at.slice(0,10)<since) break;
        before = changes.at(-1).id;
      }
      const rows = [...new Map(collected.slice().reverse().map((row) => [row.assignment_id,row])).values()].reverse();
      current.text = this.#ui.state.board.name + ' · Ostatnie 7 dni\n' + rows
        .map((row) => '• ' + row.title + ' — ' + (CHANGE[row.code] || 'Zmieniono')).join('\n') + '\n' +
        routeLink(current.board,{view:'changes'});
      body().innerHTML = rows.length ? '<ul class="panel-list">' + rows.map((row) =>
        '<li><div>' + esc(row.title) + '<small>' + esc(CHANGE[row.code] || 'Zmieniono') + '</small></div></li>').join('') +
        '</ul>' + button('Skopiuj podsumowanie',{action:'copy-digest',glyph:'copy'}) : '<p class="muted">Brak zmian w ostatnich 7 dniach.</p>';
    } catch (error) { if (this.#alive(current)) this.note(explain(error)); }
  }

  async showAsset(assets, index, repo, board, trigger) {
    if (!assets.length) return;
    this.closeAsset(false);
    this.#asset = {assets, index, repo, board, trigger:trigger || document.activeElement, version:0};
    $('asset-dialog').showModal();
    $('asset-dialog').querySelector('[data-action="close-asset"]').focus();
    await this.#renderAsset();
  }

  closeAsset(restore = true) {
    const current = this.#asset;
    if (!current) return;
    this.#asset = null;
    if (current.url) URL.revokeObjectURL(current.url);
    $('asset-dialog').close();
    if (restore) this.#ui.restoreFocus(current.trigger);
  }

  stepAsset(direction) {
    const current = this.#asset;
    if (!current) return;
    const next = current.index + direction;
    if (next < 0 || next >= current.assets.length) return;
    current.index = next;
    this.#renderAsset();
  }

  async #renderAsset() {
    const current = this.#asset;
    const asset = current.assets[current.index];
    const version = ++current.version;
    if (current.url) URL.revokeObjectURL(current.url);
    current.url = '';
    current.blob = null;
    $('asset-title').textContent = asset.name || 'Załącznik';
    $('asset-position').textContent = (current.index+1) + ' / ' + current.assets.length;
    const controls = $('asset-dialog');
    const save = controls.querySelector('[data-action="asset-download"]');
    save.disabled = true;
    controls.querySelector('[data-action="asset-prev"]').disabled = current.index === 0;
    controls.querySelector('[data-action="asset-next"]').disabled = current.index === current.assets.length - 1;
    $('asset-content').innerHTML = '<p class="muted" role="status">Otwieranie pliku…</p>';
    try {
      const blob = asset.blob || await current.repo.attachment(current.board,asset);
      if (this.#asset !== current || current.version !== version) return;
      current.blob = new Blob([blob],{type:asset.type === 'application/pdf' ? 'application/pdf' : 'image/jpeg'});
      save.disabled = false;
      if (asset.type === 'application/pdf') {
        $('asset-content').innerHTML = '<p>PDF · ' + esc(asset.name) + '</p>' +
          (asset.caption ? '<p class="muted">' + esc(asset.caption) + '</p>' : '') +
          '<p class="muted">Pobierz plik, aby go otworzyć.</p>';
      } else {
        current.url = URL.createObjectURL(current.blob);
        $('asset-content').innerHTML = '<figure><img src="' + esc(current.url) + '" alt="' +
          esc(asset.caption || asset.name || 'Zdjęcie do wpisu') + '">' +
          (asset.caption ? '<figcaption>' + esc(asset.caption) + '</figcaption>' : '') + '</figure>';
      }
    } catch (error) {
      if (this.#asset === current && current.version === version) {
        $('asset-content').innerHTML = '<p class="inline-message" role="alert">' + esc(explain(error)) + '</p>' +
          button('Spróbuj ponownie',{action:'asset-retry',glyph:'refresh'});
      }
    }
  }

  async #calendarExport(entry = null, schedule = false) {
    const {state} = this.#ui;
    const {board,repo,prefs} = state;
    if (!board) return;
    const day = today();
    let rows = entry ? [entry] : [];
    if (!entry && !schedule) {
      let part;
      do {
        part = await repo.list(board.id,{view:'calendar',day,from:day,to:shift(day,180),offset:rows.length,limit:160});
        rows.push(...part);
      } while (part.length === 160);
    }
    const ical = calendarFile(rows,{board,minutes:prefs.alarm,
      schedule:schedule ? state.schedule : []});
    if (!ical.includes('BEGIN:VEVENT')) { this.#ui.say('Brak wpisów z datą do wyeksportowania.'); return; }
    download(new Blob([ical],{type:'text/calendar;charset=utf-8'}), schedule ? 'homeworker-plan-lekcji.ics' : 'homeworker-terminy.ics');
    this.#ui.say('Pobrano plik kalendarza');
  }

  async #submit(form) {
    const formData = new FormData(form);
    const name = form.dataset.form;
    const send = form.querySelector('[type="submit"]');
    const data = Object.fromEntries(formData);
    await this.#work(async (current) => {
      const {repo,board} = current;
      if (name === 'join' || name === 'new-board') {
        const token = inviteToken(data.invite);
        if (name === 'join' && !token) throw new Error('Wklej pełny odnośnik z zaproszeniem.');
        if (name === 'new-board' && !data.name.trim()) throw new Error('Podaj nazwę klasy.');
        const next = name === 'join' ? await this.#ui.shared.join(token) : await this.#ui.shared.create(data.name.trim());
        current.busy = false; this.close(false);
        await this.#ui.selectBoard(next);
      } else if (name === 'preferences') {
        const state = this.#ui.state;
        state.prefs.theme = data.theme;
        state.prefs.compact = formData.has('compact');
        state.prefs.alarm = Number(data.alarm);
        state.prefs.notify = formData.has('notify');
        if (state.prefs.notify && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
        this.#ui.savePrefs();
        this.#ui.applyTheme();
        this.note(state.prefs.notify && (!('Notification' in window) || Notification.permission !== 'granted')
          ? 'Ustawienia zapisano. Przypomnienia będą widoczne na tablicy.' : 'Ustawienia zapisano');
      } else if (name === 'class-settings') {
        const updated = await repo.manage(board,'settings',{name:data.name.trim(),retention:Number(data.retention)});
        this.#ui.updateBoard(updated);
        this.note('Ustawienia klasy zapisano');
      } else if (name === 'invite') {
        const invite = await repo.invite(board,data.role);
        if (!this.#alive(current)) return;
        current.invite = inviteURL(invite.token);
        await this.#owner(current);
        $('new-invite').innerHTML = field('Odnośnik do skopiowania','<input id="invite-value" readonly value="' +
          esc(current.invite) + '">') + button('Kopiuj zaproszenie',{action:'copy-invite',glyph:'copy'});
        $('invite-value').focus();
        $('invite-value').select();
      } else if (name === 'report') {
        await repo.report(board,current.entry.id,data.reason);
        current.busy = false; this.close(); this.#ui.say('Zgłoszenie wysłane do opiekuna.');
      } else if (name === 'slot') {
        if (data.end_time<=data.start_time) throw new Error('Koniec lekcji musi być po jej rozpoczęciu.');
        const rows = await repo.scheduleChange(board,current.slot.id,{...data,weekday:Number(data.weekday)});
        if (!this.#alive(current)) return;
        this.#ui.setSchedule(rows);
        current.busy = false; this.close(); this.#ui.say('Plan lekcji zapisano.');
      }
    },send);
  }

  async action(name, node) {
    const trigger = node;
    const key = node.dataset.id;
    const value = node.dataset.value;
    const current = this.#current;
    const {state} = this.#ui;
    const repo = state.repo;
    const board = state.board?.id;
    const original = current?.trigger ?? trigger;
    const entryFor = () => (current?.entry?.id === key ? current.entry : this.#ui.entryFor(key));
    switch (name) {
      case 'more': this.more(trigger); break;
      case 'help': this.help(trigger); break;
      case 'classes': this.classes(trigger); break;
      case 'settings': await this.settings(trigger); break;
      case 'close-panel': this.close(); break;
      case 'entry-menu': { const entry = entryFor(); if (entry) this.entryMenu(entry,trigger); break; }
      case 'history': { const entry = entryFor(); if (entry) await this.history(entry,original); break; }
      case 'report': { const entry = entryFor(); if (entry) this.report(entry,original); break; }
      case 'slot': this.slot(state.schedule.find((slot) => slot.id === key),trigger); break;
      case 'digest': await this.digest(trigger); break;
      case 'copy-digest': await copyText(current.text); this.note('Podsumowanie skopiowano'); break;
      case 'close-asset': this.closeAsset(); break;
      case 'asset-prev': this.stepAsset(-1); break;
      case 'asset-next': this.stepAsset(1); break;
      case 'asset-retry': await this.#renderAsset(); break;
      case 'asset-download': if (this.#asset?.blob) download(this.#asset.blob,this.#asset.assets[this.#asset.index].name); break;
      case 'asset': { const entry = entryFor(); if (entry) await this.showAsset(entry.attachments,Number(value),repo,board,trigger); break; }
      case 'version-assets': {
        const version = current?.versions?.find((row) => String(row.id) === value);
        if (version) await this.showAsset(normalizeEntry(version.snapshot).attachments,0,repo,board,trigger);
        break;
      }
      case 'history-more':
        await this.#work(async (selection) => {
          const versions = await selection.repo.versions(selection.board,selection.entry.id,selection.versions.at(-1)?.id);
          if (!this.#alive(selection)) return;
          selection.versions.push(...versions.filter((version) => version.assignment_id === selection.entry.id));
          selection.more = versions.length === 25;
          this.#drawHistory(selection);
          body().querySelector('[data-action="history-more"]')?.focus({preventScroll:true});
        },trigger);
        break;
      case 'restore-version':
        await this.#work(async (selection) => {
          const version = selection.versions?.find((row) => String(row.id) === value && row.assignment_id === selection.entry.id);
          if (!version) return;
          const result = await selection.repo.restore(selection.board,selection.entry,id(),version.id);
          if (!this.#alive(selection)) return;
          if (result.state !== 'ok') { this.note('Wpis zmienił się. Otwórz historię ponownie.'); return; }
          selection.busy = false; this.close();
          this.#ui.afterSave(result.entry,true,1,'Przywrócono treść wersji');
        },trigger);
        break;
      case 'accept-confirm':
        await this.#work(async (selection) => {
          await selection.confirm();
          if (this.#current === selection) { selection.busy = false; this.close(); }
        },trigger);
        break;
      case 'trash-confirm': {
        const entry = entryFor();
        if (entry) this.confirm('Przenieść do kosza?',entry.title + ' · Wpis będzie można później przywrócić.',() => this.trash(entry,true),'Przenieś do kosza',original);
        break;
      }
      case 'untrash': {
        const entry = entryFor();
        if (entry) await this.#work(async (selection) => { await this.trash(entry,false); selection.busy = false; this.close(); },trigger);
        break;
      }
      case 'purge-entry': {
        const entry = entryFor();
        if (entry) this.confirm('Usunąć trwale?',entry.title + ' · Wpis, historia i załączniki zostaną usunięte z planu.',() => this.#purge(entry),'Usuń trwale',original);
        break;
      }
      case 'purge-expired':
        this.confirm('Opróżnić starszy kosz?','Usuniętych wpisów, historii ani plików nie uda się przywrócić.',() => this.#purge(null),'Opróżnij kosz',original);
        break;
      case 'cleanup': await this.#work(async (selection) => {
        const count = await selection.repo.clean(selection.board,true);
        this.note(count ? 'Nie wszystkie pliki udało się usunąć.' : 'Brak plików oczekujących na usunięcie.');
        await this.#owner(selection);
      },trigger); break;
      case 'copy-entry': await copyText(routeLink(board,{view:'entry',id:key})); this.#ui.say('Odnośnik do wpisu skopiowano'); break;
      case 'copy-day': await copyText(routeLink(board,{view:'calendar',date:value})); this.#ui.say('Odnośnik do dnia skopiowano'); break;
      case 'copy-board': await copyText(routeLink(board,{view:'home'})); this.note('Odnośnik do planu skopiowano'); break;
      case 'copy-board-id': await copyText(board); this.note('Identyfikator klasy skopiowano'); break;
      case 'copy-invite': await copyText(current.invite); this.note('Zaproszenie skopiowano'); break;
      case 'backup-export': await this.#work(async (selection) => {
        const data = await selection.repo.export(selection.board);
        download(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),'homeworker-kopia-' + today() + '.json');
        this.note('Eksport wpisów i historii pobrano.');
      },trigger); break;
      case 'calendar-export': await this.#calendarExport(); break;
      case 'schedule-export': await this.#calendarExport(null,true); break;
      case 'export-entry': { const entry = entryFor(); if (entry) await this.#calendarExport(entry); break; }
      case 'accept-invite': await this.#work(async (selection) => {
        const next = await this.#ui.shared.join(selection.token);
        selection.busy = false; this.close(false);
        await this.#ui.selectBoard(next);
      },trigger); break;
      case 'revoke-invite': case 'resolve-report': await this.#work(async (selection) => {
        await selection.repo.manage(selection.board,name === 'revoke-invite' ? 'revoke' : 'resolve',{id:key});
        await this.#owner(selection);
        this.note(name === 'revoke-invite' ? 'Zaproszenie wycofano.' : 'Zgłoszenie zamknięto.');
      },trigger); break;
      case 'remove-member':
        this.confirm('Odebrać dostęp?',value + ' straci dostęp do tablicy. Możesz potem utworzyć nowe zaproszenie.',
          async () => { await repo.manage(board,'remove',{id:key}); this.#ui.say('Dostęp odebrano'); },'Odbierz dostęp',original);
        break;
      case 'remove-slot': {
        const slot = current.slot;
        const schedule = await repo.scheduleChange(board,slot.id,null);
        this.#ui.setSchedule(schedule); this.close(); this.#ui.say('Lekcję usunięto z planu.');
        break;
      }
      case 'outbox': this.outbox(trigger); break;
      case 'discard-job':
        this.confirm('Usunąć szkic?', 'Treść zostanie usunięta z tego urządzenia.', async () => {
          await store.remove(outboxKey(this.#ui.scope(),key));
          await this.#ui.pending();
        }, 'Usuń szkic', original);
        break;
      case 'review-job': {
        const job = state.jobs.find((job) => job.entry === key);
        if (job) { this.close(false); await this.#ui.editor.open({job,trigger:original}); }
        break;
      }
      case 'sync': this.close(); await this.#ui.editor.sync(true); break;
      case 'install': await this.#ui.install(); break;
      case 'edit': case 'move': case 'duplicate': case 'confirm-entry': {
        const entry = entryFor();
        if (entry) {
          this.close(false);
          await this.#ui.editor.open({entry,trigger:original,mode:name});
          if (name === 'confirm-entry') {
            const certainty = $('entry-certainty');
            certainty.value = 'confirmed';
            certainty.dispatchEvent(new Event('input',{bubbles:true}));
            await this.#ui.editor.submit();
          }
        }
        break;
      }
    }
  }
}
