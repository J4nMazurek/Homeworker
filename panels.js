import {ACTIVITY, CHANGE, calendarFile, cap, dateStamp, dateText, id, normalizeEntry, shift, today, validDay} from './model.js';
import {explain, store} from './data.js';
import {button, empty, entryMeta, esc, icon, options, routeLink} from './views.js';
import {outboxKey} from './editor.js';

const $ = (name) => document.getElementById(name);
const panel = () => $('panel');
const body = () => $('panel-body');
const actionBar = (html) => '<div class="actions">' + html + '</div>';
const field = (label, input) => '<label class="field"><span>' + esc(label) + '</span>' + input + '</label>';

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
      button('Ustawienia',{action:'settings',glyph:'settings',style:'nav-link'}) +
      button('Skopiuj odnośnik do tablicy',{action:'copy-board',glyph:'link',style:'nav-link'}) +
      button('Pomoc',{action:'help',glyph:'help',style:'nav-link'}) + '</div>',trigger);
  }

  help(trigger) {
    this.#show('help','Pomoc', [
      ['Wspólna tablica','Każdy z odnośnikiem może dodawać, zmieniać i usuwać wpisy. Komentarze są anonimowe. Kolejny głos w tym samym kierunku cofa Twój głos.'],
      ['Zrobione u mnie','Zaznaczenie pracy lub etapu projektu dotyczy tylko tego urządzenia. Sprawdziany i kartkówki są terminami w planie.'],
      ['Słabe połączenie','Wczytane widoki można otworzyć offline. Szkic i niewysłany wpis pozostają na tym urządzeniu.'],
    ].map(([title,text]) => '<div><h3>' + esc(title) + '</h3><p class="muted">' + esc(text) + '</p></div>').join('') +
      button('Dodaj do ekranu głównego',{action:'install',glyph:'download'}), trigger);
  }

  installHelp() {
    this.#show('install','Dodaj Homeworker do ekranu',
      '<p>Na iPhonie otwórz stronę w Safari, wybierz Udostępnij, a potem „Do ekranu początkowego”.</p>' +
      '<p>W Chrome lub Edge otwórz menu przeglądarki i wybierz instalację lub dodanie do ekranu głównego.</p>');
  }

  settings(trigger) {
    const {state} = this.#ui;
    this.#show('settings','Ustawienia',
      '<form class="setting-card" data-form="preferences"><h3>Na tym urządzeniu</h3>' +
      '<label class="check-line"><input name="opaque" type="checkbox"' + (state.prefs.opaque ? ' checked' : '') + '> Ogranicz przezroczystość</label>' +
      '<label class="check-line"><input name="compact" type="checkbox"' + (state.prefs.compact ? ' checked' : '') + '> Zwięzła lista na komputerze</label>' +
      '<label class="check-line"><input name="notify" type="checkbox"' + (state.prefs.notify ? ' checked' : '') + '> Przypominaj, gdy otwieram plan</label>' +
      field('Przypomnienie w pliku kalendarza','<select name="alarm">' +
        options({'0':'Bez przypomnienia','30':'30 minut wcześniej','60':'Godzinę wcześniej','1440':'Dzień wcześniej'},String(state.prefs.alarm)) +
        '</select>') + '<button class="primary" type="submit">Zapisz ustawienia</button></form>' +
      actionBar(button('Dodaj do ekranu głównego',{action:'install',glyph:'download'}) +
        (state.jobs.length ? button('Wpisy do wysłania',{action:'outbox',glyph:'clock'}) : '')), trigger);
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
    const item = (name, action, glyph, style='nav-link') => button(name,{action,id:entry.id,glyph,style});
    if (entry.pending) { this.outbox(trigger); return; }
    const html = '<div class="setting-card">' +
      (!entry.deleted ? item('Edytuj wpis','edit','edit') + item('Zmień termin','move','calendar') +
        (entry.certainty !== 'confirmed' ? item('Potwierdź informację','confirm-entry','check') : '') +
        item('Duplikuj jako nowy wpis','duplicate','copy') : '') +
      item('Historia zmian','history','history') +
      item('Skopiuj odnośnik','copy-entry','link') +
      (validDay(entry.due_start) || validDay(entry.event_on) ? item('Dodaj do kalendarza','export-entry','download') : '') +
      (entry.deleted ? item('Przywróć z kosza','untrash','refresh') :
        item('Przenieś do kosza','trash-confirm','trash','nav-link danger-text')) +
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
          esc(dateStamp(version.changed_at)) +
          '</small></p><h3>' + esc(prior.title) + '</h3>' + entryMeta(prior,false) +
          '<dl><dt>Przedmiot i aktywność</dt><dd>' + esc([cap(prior.subject) || prior.legacy_subject,ACTIVITY[prior.kind]].filter(Boolean).join(' · ')) +
          '</dd>' + (prior.description ? '<dt>Notatka</dt><dd>' + esc(prior.description) + '</dd>' : '') +
          (prior.checkpoints.length ? '<dt>Etapy projektu</dt><dd>' + esc(prior.checkpoints.join('\n')) + '</dd>' : '') +
          (diff ? '<dt>Co się wtedy zmieniło</dt><dd>' + esc(diff) + '</dd>' : '') + '</dl>' +
          actionBar(button('Przywróć treść',{action:'restore-version',value:version.id}) + files) + '</article>';
      }).join('') : '<p class="muted">Brak wcześniejszych wersji.</p>') +
      (current.more ? button('Pokaż starsze',{action:'history-more'}) : '');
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

  async #calendarExport(entry = null) {
    const {state} = this.#ui;
    const {board,repo,prefs} = state;
    if (!board) return;
    const day = today();
    let rows = entry ? [entry] : [];
    if (!entry) {
      let part;
      do {
        part = await repo.list(board.id,{view:'calendar',day,from:day,to:shift(day,180),offset:rows.length,limit:160});
        rows.push(...part);
      } while (part.length === 160);
    }
    const ical = calendarFile(rows,{board,minutes:prefs.alarm});
    if (!ical.includes('BEGIN:VEVENT')) { this.#ui.say('Brak wpisów z datą do wyeksportowania.'); return; }
    download(new Blob([ical],{type:'text/calendar;charset=utf-8'}), 'homeworker-terminy.ics');
    this.#ui.say('Pobrano plik kalendarza');
  }

  async #submit(form) {
    if (form.dataset.form !== 'preferences') return;
    const values = new FormData(form);
    await this.#work(async () => {
      const {prefs} = this.#ui.state;
      prefs.opaque = values.has('opaque');
      prefs.compact = values.has('compact');
      prefs.alarm = Number(values.get('alarm'));
      prefs.notify = values.has('notify');
      if (prefs.notify && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
      this.#ui.savePrefs();
      this.#ui.applyAppearance();
      this.note(prefs.notify && (!('Notification' in window) || Notification.permission !== 'granted')
        ? 'Ustawienia zapisano. Przypomnienia będą widoczne na tablicy.' : 'Ustawienia zapisano');
    },form.querySelector('[type="submit"]'));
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
      case 'settings': await this.settings(trigger); break;
      case 'close-panel': this.close(); break;
      case 'entry-menu': { const entry = entryFor(); if (entry) this.entryMenu(entry,trigger); break; }
      case 'history': { const entry = entryFor(); if (entry) await this.history(entry,original); break; }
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
      case 'copy-entry': await copyText(routeLink(board,{view:'entry',id:key})); this.#ui.say('Odnośnik do wpisu skopiowano'); break;
      case 'copy-day': await copyText(routeLink(board,{view:'calendar',date:value})); this.#ui.say('Odnośnik do dnia skopiowano'); break;
      case 'copy-board': await copyText(routeLink(board,{view:'home'})); this.note('Odnośnik do planu skopiowano'); break;
      case 'calendar-export': await this.#calendarExport(); break;
      case 'export-entry': { const entry = entryFor(); if (entry) await this.#calendarExport(entry); break; }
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
