import {ACTIVITY, CONFIDENCE, SUBJECTS, canComplete, cap, dateText, fullDate, id, isAssessment, isDateRange, monday,
  normalizeEntry, resolveDeadline, safeLink, shift, today, validDay} from './model.js';
import {explain, makeAttachment, store} from './data.js';
import {button, contentOf, entryMeta, esc, icon, options} from './views.js';

const $ = (name) => document.getElementById(name);
const nonTasks = new Set(['lesson','announcement','event','change']);
const $form = () => $('editor-form');
const field = (name) => $form().elements.namedItem(name);
const clone = (value) => structuredClone(value);
const assetInfo = ({blob, bucket, ...metadata}) => metadata;
const newDate = (choice, date = '', end = '') => ({choice, date, end});

function draftFrom(entry, launchDate, subject, duplicate) {
  const date = duplicate ? newDate('unknown') : entry?.date_mode === 'exact' && validDay(entry.due_start)
    ? newDate('exact', entry.due_start) : isDateRange(entry?.date_mode) && validDay(entry.due_start)
      ? newDate('range', entry.due_start, entry.due_end) : launchDate ? newDate('exact', launchDate) : newDate('unknown');
  return {
    ...date, subject: entry?.subject || subject || '', title: entry?.title || '', kind: entry?.kind || 'other',
    certainty: duplicate ? 'uncertain' : entry?.certainty || 'uncertain', description: entry?.description || '',
    checkpoints: entry?.checkpoints?.join('\n') || '',
    url: entry?.url || '', event: duplicate ? '' : entry?.event_on || '', time: duplicate ? '' : entry?.event_time?.slice(0,5) || '',
    actionable: entry ? canComplete(entry) : true, status: duplicate ? 'open' : entry?.status || 'open',
    assets: duplicate ? [] : entry?.attachments || [], repeat: 1,
  };
}

function resolvedDate(draft) {
  return resolveDeadline(draft.choice,draft.date,draft.end);
}

function upgradeDraft(draft) {
  if (draft.end === undefined && ['week','next-week','range'].includes(draft.choice) && validDay(draft.date)) {
    const date = monday(draft.date);
    return {...draft,...newDate('range',date,shift(date,6))};
  }
  if (draft.choice === 'lesson') return {...draft,choice:'exact'};
  if (['week','next-week'].includes(draft.choice)) return {...draft,...newDate('range')};
  return {...draft,end:draft.end || ''};
}

export function draftKey(scope, entry = 'new') { return scope + ':draft:' + entry; }
export function outboxKey(scope, entry) { return scope + ':outbox:' + entry; }

export class Editor {
  #ui;
  #session = null;
  #pendingSave = Promise.resolve();
  #queueRunning = false;
  #objectUrls = [];

  constructor(ui) {
    this.#ui = ui;
    $form().addEventListener('submit', (event) => {
      event.preventDefault();
      this.submit();
    });
    $form().addEventListener('input', (event) => this.#track(event));
    $('entry-file-input').addEventListener('change', (event) => this.#files(event.target));
    $('entry-camera-input').addEventListener('change', (event) => this.#files(event.target));
    $('editor').addEventListener('cancel', (event) => { event.preventDefault(); this.close(); });
    $('editor').addEventListener('close', () => this.#revoke());
  }

  get openNow() { return Boolean(this.#session); }
  get busy() { return Boolean(this.#session?.busy); }

  async open({entry = null, trigger, date, subject, job, mode} = {}) {
    const {state} = this.#ui;
    if (!state.board || this.#session) return;
    const board = state.board.id;
    const scope = this.#ui.scope();
    const duplicate = mode === 'duplicate';
    const key = draftKey(scope, duplicate ? 'duplicate-' + entry.id : job ? job.draftId : entry?.id);
    const session = {
      scope, board, repo: state.repo, key, trigger, mode, base: duplicate ? null : entry, job,
      entryId: job?.entry || (duplicate ? id() : entry?.id || id()), busy: false,
      draft: draftFrom(entry, date, subject, duplicate), dirty: false,
    };
    this.#session = session;
    let restored;
    try { restored = await store.get(key); } catch { /* The form remains available for a manual retry. */ }
    if (this.#session !== session || this.#ui.scope() !== scope) { this.#session = null; return; }
    if (restored?.draft && !job) {
      session.draft = restored.draft;
      session.entryId = restored.entryId;
      session.base = restored.base || session.base;
      session.dirty = true;
    }
    if (job) {
      const {data} = job;
      session.base = job.base;
      session.draft = job.draft || {
        ...draftFrom(normalizeEntry(data), null, '', false),
        assets: [...normalizeEntry(data).attachments.filter((asset) => !job.files.some((f) => f.id === asset.id)), ...job.files],
      };
      session.dirty = true;
      session.latest = job.latest;
    }
    session.draft = upgradeDraft(session.draft);
    this.#setFields();
    $('editor').showModal();
    const first = session.draft.subject ? (mode === 'move' ? $('date-options').querySelector('button') : field('title')) : field('subject');
    first?.focus({preventScroll:true});
    if (job?.state === 'review') this.#showReview(job.reason, job.latest);
  }

  #setFields() {
    const session = this.#session;
    const {draft, base, mode} = session;
    const prefs = this.#ui.state.prefs;
    $('editor-heading').textContent = mode === 'duplicate' ? 'Duplikat wpisu' :
      mode === 'move' ? 'Zmień termin' : base ? 'Edytuj wpis' : 'Nowy wpis';
    $('editor-context').textContent = this.#ui.state.repo.demo ? 'Zapis lokalny · Demo' : '';
    $('editor-context').hidden = !this.#ui.state.repo.demo;
    field('subject').innerHTML = options(SUBJECTS, draft.subject, 'Wybierz przedmiot');
    $('subject-hint').hidden = !base?.legacy_subject || Boolean(draft.subject);
    $('subject-hint').textContent = 'Dawny przedmiot: ' + (base?.legacy_subject ?? '') + '. Wybierz przedmiot z listy.';
    const recents = prefs.recent.filter((value) => SUBJECTS.includes(value) && value !== draft.subject).slice(0,3);
    $('recent-subjects').hidden = !recents.length || Boolean(base);
    $('recent-subjects').innerHTML = recents.map((subject) =>
      button(cap(subject), {action:'recent-subject', value:subject, style:'chip'})).join('');
    field('kind').innerHTML = options(ACTIVITY, draft.kind);
    field('certainty').innerHTML = options(CONFIDENCE, draft.certainty);
    for (const name of ['title','description','checkpoints','url','event','time','status','repeat']) field(name).value = draft[name] ?? '';
    field('actionable').checked = draft.actionable;
    $('actionable-field').hidden = isAssessment(draft.kind);
    field('actionable').disabled = isAssessment(draft.kind);
    $('entry-advanced').open = Boolean(draft.description || draft.checkpoints || draft.event || draft.url || draft.status === 'cancelled');
    $('entry-files').open = draft.assets.length > 0;
    $('repeat-field').hidden = Boolean(base);
    $('checkpoints-field').hidden = draft.kind !== 'project' && !draft.checkpoints;
    $('entry-status-field').hidden = !base;
    $('file-errors').replaceChildren();
    $('file-errors').hidden = true;
    $('editor-conflict').hidden = true;
    this.#message('');
    this.#dateFields();
    this.#drawAssets();
    this.#saveState(false, session.dirty ? 'Przywrócono szkic' : '');
  }

  #dateFields(selected, focus) {
    const {draft} = this.#session;
    const day = today();
    const choices = [
      ['today','Dzisiaj',day], ['tomorrow','Jutro',shift(day,1)],
      ['exact','Data',draft.date], ['range','Zakres dat',draft.date], ['unknown','Do ustalenia',draft.date],
    ];
    if (selected) {
      const choice = choices.find(([key]) => key === selected);
      if (!choice) return;
      Object.assign(draft, newDate(selected, choice[2], draft.end));
    }
    const range = draft.choice === 'range';
    const custom = draft.choice === 'exact' || range;
    $('date-options').innerHTML = choices.map(([key,label]) =>
      button(label, {action:'date-choice', value:key, style:'chip', key:'date-' + key,
        extra:' aria-pressed="' + (key === draft.choice) + '"'})).join('');
    $('date-row').hidden = !custom;
    field('date').disabled = !custom;
    field('date').required = custom;
    field('date').value = draft.date || '';
    $('date-label').textContent = range ? 'Od' : 'Data terminu';
    $('date-end-field').hidden = !range;
    field('end').disabled = !range;
    field('end').required = range;
    field('end').value = draft.end || '';
    if (focus) {
      if (custom) field('date').focus({preventScroll:true});
      else $('date-options').querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
    }
    this.#dateSummary();
  }

  #dateSummary() {
    const {draft} = this.#session;
    const date = resolvedDate(draft);
    const range = draft.choice === 'range';
    const reversed = range && validDay(draft.date) && validDay(draft.end) && draft.end<draft.date;
    field('end').setCustomValidity(reversed ? 'Data końcowa musi przypadać w tym samym dniu lub później.' : '');
    field('end').min = range && validDay(draft.date) ? draft.date : '1900-01-01';
    const exact = date?.date_mode === 'exact';
    field('repeat').disabled = !exact;
    if (!exact) field('repeat').value = '1';
    else field('repeat').value = String(draft.repeat || 1);
    const hint = date ? dateText({...date,kind:draft.kind,actionable:draft.actionable}) || 'Bez terminu' :
      range ? 'Wybierz początek i koniec' : 'Wybierz datę';
    $('date-preview').textContent = date?.due_end && date.due_end < today()
      ? 'Wybrano minioną datę' : reversed ? 'Data końcowa nie może być wcześniejsza.' : '';
    $('save-date').textContent = exact ? fullDate(date.due_start) : date?.date_mode === 'range'
      ? fullDate(date.due_start) + ' – ' + fullDate(date.due_end) : hint;
    $('details-summary').textContent = draft.kind === 'other' ? '' : ACTIVITY[draft.kind];
  }

  #track(event) {
    const session = this.#session;
    if (!session || session.busy) return;
    const target = event.target;
    if (target.dataset.caption !== undefined) {
      const asset = session.draft.assets[Number(target.dataset.caption)];
      if (asset) asset.caption = target.value;
    } else if (target.name && target.name in session.draft) {
      session.draft[target.name] = target.type === 'checkbox' ? target.checked :
        target.name === 'repeat' ? Number(target.value) : target.value;
    } else return;
    if (target.name === 'kind') {
      $('actionable-field').hidden = isAssessment(target.value);
      field('actionable').disabled = isAssessment(target.value);
      field('actionable').checked = !isAssessment(target.value) && !nonTasks.has(target.value);
      session.draft.actionable = field('actionable').checked;
      $('checkpoints-field').hidden = target.value !== 'project' && !session.draft.checkpoints;
    }
    if (target.name === 'subject') this.#dateFields();
    this.#dateSummary();
    this.#changed();
  }

  #changed() {
    const session = this.#session;
    if (!session) return;
    session.dirty = true;
    const copy = clone({draft:session.draft, entryId:session.entryId, base:session.base});
    this.#pendingSave = this.#pendingSave.catch(() => {}).then(async () => {
      await store.put(session.key, copy);
      if (this.#session === session && !session.busy) $('draft-status').textContent = 'Szkic na tym urządzeniu';
    });
    this.#pendingSave.catch(() => {
      if (this.#session === session && !session.busy) $('draft-status').textContent = 'Szkic jest tylko w otwartym oknie';
    });
  }

  #message(text) {
    const node = $('editor-message');
    node.textContent = text;
    node.hidden = !text;
    if (text) node.scrollIntoView({block:'nearest'});
  }

  #saveState(busy, status) {
    if (!this.#session) return;
    this.#session.busy = busy;
    $('editor-save').disabled = busy;
    $('editor-save').textContent = busy ? 'Zapisywanie…' : 'Zapisz wpis';
    $('editor').setAttribute('aria-busy', String(busy));
    // Keep progress visible in the footer and prevent changes to the draft during the request.
    $('editor').querySelector('.editor-body').inert = busy;
    for (const control of $('editor').querySelectorAll('[data-action="close-editor"]')) control.disabled = busy;
    if (status !== undefined) $('draft-status').textContent = status;
  }

  #revoke() {
    for (const url of this.#objectUrls) URL.revokeObjectURL(url);
    this.#objectUrls = [];
  }

  #drawAssets() {
    const {draft} = this.#session;
    this.#revoke();
    $('file-summary').textContent = draft.assets.length ? String(draft.assets.length) : '';
    $('editor-assets').innerHTML = draft.assets.map((file, i) => {
      let tile = icon('paperclip');
      if (file.blob && file.type === 'image/jpeg') {
        const url = URL.createObjectURL(file.blob);
        this.#objectUrls.push(url);
        tile = '<img src="' + esc(url) + '" alt="Podgląd ' + esc(file.name) + '">';
      }
      return '<div class="edit-asset"><span class="edit-asset-preview">' + tile + '</span><label class="field"><span>' +
        esc(file.name) + '</span><input data-caption="' + i + '" type="text" maxlength="240" value="' + esc(file.caption) +
        '" placeholder="Krótki opis pliku"></label>' +
        button('', {action:'remove-asset',value:i,glyph:'close',style:'icon-button',label:'Usuń załącznik ' + file.name}) + '</div>';
    }).join('');
  }

  async #files(input) {
    const files = [...input.files];
    input.value = '';
    const session = this.#session;
    if (!session || session.busy || !files.length) return;
    this.#saveState(true, 'Przygotowanie plików…');
    const errors = [];
    for (const file of files) {
      if (session.draft.assets.length >= 5) { errors.push(file.name + ' — przekroczono limit 5 plików.'); continue; }
      try { session.draft.assets.push(await makeAttachment(file, session.board, session.entryId)); }
      catch (error) { errors.push(file.name + ' — ' + explain(error)); }
    }
    this.#drawAssets();
    this.#saveState(false, '');
    $('file-errors').replaceChildren(...errors.map((error) => Object.assign(document.createElement('li'),{textContent:error})));
    $('file-errors').hidden = !errors.length;
    if (session.draft.assets.length) this.#changed();
    $('entry-files').querySelector('[data-action="choose-files"]').focus({preventScroll:true});
  }

  async close() {
    const session = this.#session;
    if (!session || session.busy) return;
    try { await this.#pendingSave; }
    catch {
      this.#message('Szkicu nie udało się zapisać. Możesz jeszcze skopiować tekst lub zamknąć okno bez zapisu.');
      $('editor-conflict').hidden = false;
      $('editor-conflict').innerHTML = button('Zamknij bez zapisu', {action:'editor-close-force',style:'quiet danger-text'});
      return;
    }
    this.#close(session);
  }

  #close(session) {
    if (this.#session !== session) return;
    this.#session = null;
    if ($('editor').open) $('editor').close();
    this.#ui.restoreFocus(session.trigger);
    this.#ui.pending();
  }

  #data() {
    const {draft} = this.#session;
    const date = resolvedDate(draft);
    if (!draft.title.trim() || !SUBJECTS.includes(draft.subject)) throw new Error('Uzupełnij przedmiot i treść wpisu.');
    if (!date) throw new Error('Wybierz prawidłową datę.');
    const url = safeLink(draft.url);
    if (draft.url.trim() && !url) throw new Error('Podaj pełny adres zaczynający się od https:// lub http://.');
    if (draft.time && !validDay(draft.event)) throw new Error('Do godziny wydarzenia dodaj datę.');
    const checkpoints = [...new Set((draft.checkpoints || '').split(/\r?\n/).map((text) => text.trim()).filter(Boolean))];
    if (checkpoints.length > 8 || checkpoints.some((text) => text.length > 120)) {
      throw new Error('Podaj do ośmiu etapów. Każdy może mieć do 120 znaków.');
    }
    return {
      ...date, subject:draft.subject, kind:draft.kind, title:draft.title.trim(), description:draft.description.trim(),
      certainty:draft.certainty, event_on:validDay(draft.event) ? draft.event : null, event_time:draft.time || null,
      status:draft.status || 'open', actionable:canComplete(draft), url:url || null,
      attachments:draft.assets.filter((asset) => asset.bucket !== 'hw-photos').map(assetInfo),
      photos:draft.assets.filter((asset) => asset.bucket === 'hw-photos').map((asset) => asset.path),
      checkpoints,
    };
  }

  async submit(allowDuplicate = false) {
    const session = this.#session;
    if (!session || session.busy) return;
    let data;
    try { data = this.#data(); }
    catch (error) { this.#message(explain(error)); return; }
    const {draft, repo, board, scope} = session;
    const previous = session.job;
    const revision = session.base?.revision ?? null;
    const repeat = !session.base && data.date_mode === 'exact' ? draft.repeat : 1;
    const request = previous && JSON.stringify(previous.data) === JSON.stringify(data) &&
      previous.revision === revision && previous.repeat === repeat ? previous.request : id();
    const job = {
      scope, entry:session.entryId, request, base:session.base, revision, data, repeat, duplicate:allowDuplicate,
      files:draft.assets.filter((asset) => asset.blob), draft:clone(draft), state:'queued',
      draftId:session.key.slice(draftKey(scope,'').length), queueTime:Date.now(),
    };
    this.#saveState(true, 'Zabezpieczanie szkicu…');
    this.#message('');
    $('editor-conflict').hidden = true;
    let durable = false;
    try {
      await this.#pendingSave.catch(() => {});
      if (!repo.demo) {
        await store.put(outboxKey(scope,job.entry),job);
        durable = true;
      }
      session.job = job;
      const response = await repo.save(board, job, (fileId) => {
        const file = job.files.find((asset) => asset.id === fileId);
        $('draft-status').textContent = file ? 'Wysyłanie: ' + file.name : 'Zapisywanie wpisu…';
      });
      if (response.state !== 'ok') {
        if (durable) await this.#reviewQueue(job,response);
        this.#showReview(response.state,response.entry);
        return;
      }
      if (durable) await store.remove(outboxKey(scope,job.entry)).catch(() => {});
      await store.remove(session.key).catch(() => {});
      const recent = this.#ui.state.prefs.recent;
      this.#ui.state.prefs.recent = [data.subject,...recent.filter((subject) => subject !== data.subject)].slice(0,4);
      this.#ui.savePrefs();
      this.#close(session);
      this.#ui.afterSave(response.entry, Boolean(session.base), repeat);
    } catch (error) {
      if (durable && error.transient) {
        await store.remove(session.key).catch(() => {});
        this.#close(session);
        await this.#ui.pending();
        this.#ui.say('Wpis czeka na wysłanie. Jest zapisany na tym urządzeniu.');
      } else {
        if (durable) await this.#reviewQueue(job,{state:'error', message:explain(error)}).catch(() => {});
        this.#message(explain(error));
      }
    } finally {
      if (this.#session === session) this.#saveState(false, 'Sprawdź dane przed ponownym zapisem');
    }
  }

  async #reviewQueue(job,response) {
    const review = {...job,state:'review',reason:response.state,latest:response.entry,message:response.message};
    await store.put(outboxKey(job.scope,job.entry),review);
    await this.#ui.pending();
  }

  #showReview(reason, latest) {
    const session = this.#session;
    if (!session) return;
    session.latest = latest ? normalizeEntry(latest) : null;
    const conflict = $('editor-conflict');
    conflict.hidden = false;
    if (reason === 'duplicate' && session.latest) {
      conflict.innerHTML = '<div class="setting-card"><h3>Podobny wpis już istnieje</h3><p>' + esc(session.latest.title) +
        '</p>' + entryMeta(session.latest,false) + '<div class="actions">' +
        button('Pokaż istniejący wpis', {action:'editor-view-existing',style:'quiet'}) +
        button('Zapisz osobno', {action:'editor-save-duplicate',style:'primary'}) + '</div></div>';
    } else if (reason === 'conflict' && session.latest && !session.latest.deleted) {
      conflict.innerHTML = '<div class="setting-card"><h3>Ktoś zapisał nowszą wersję</h3><p>Twój szkic jest nadal poniżej.</p><div><strong>' +
        esc(session.latest.title) + '</strong>' + entryMeta(session.latest,false) +
        contentOf({...session.latest,attachments:[]}) + '</div>' +
        '<div class="actions">' + button('Nałóż moje zmiany na nowszą wersję',{action:'editor-merge',style:'primary'}) +
        button('Wczytaj nowszą wersję',{action:'editor-use-latest'}) + '</div></div>';
    } else if (reason === 'error') {
      this.#message(session.job?.message || 'Sprawdź dane i spróbuj wysłać wpis ponownie.');
    } else {
      conflict.innerHTML = '<div class="setting-card"><h3>Wpis został usunięty lub przeniesiony</h3><p>Możesz zachować swoją treść jako nowy wpis.</p>' +
        button('Zachowaj jako nowy',{action:'editor-save-as-new'}) + '</div>';
    }
    if (!conflict.hidden) conflict.scrollIntoView({block:'nearest'});
  }

  async #replaceDraft(merge, asNew = false) {
    const session = this.#session;
    if (!session) return;
    const local = session.draft;
    const latest = session.latest;
    if (asNew) {
      if (session.job) await store.remove(outboxKey(session.scope,session.entryId)).catch(() => {});
      await store.remove(session.key).catch(() => {});
      session.entryId = id();
      session.key = draftKey(session.scope);
      session.base = null;
      session.job = null;
      session.draft = {...local, assets:local.assets.filter((file) => file.blob).map((file) =>
        ({...file,path:session.board + '/' + session.entryId + '/' + file.path.split('/').at(-1)})), repeat:1};
      this.#setFields();
      this.#changed();
      this.#message('Możesz ponownie dodać załączniki z wcześniejszego wpisu.');
      return;
    }
    if (!latest || latest.deleted) return;
    const next = draftFrom(latest);
    if (merge) {
      const base = draftFrom(session.base);
      for (const key of Object.keys(next)) {
        if (['date','choice','end'].includes(key)) continue;
        if (JSON.stringify(local[key]) !== JSON.stringify(base[key])) next[key] = local[key];
      }
      if (JSON.stringify(resolvedDate(local)) !== JSON.stringify(resolvedDate(base))) {
        next.choice = local.choice;
        next.date = local.date;
        next.end = local.end;
      }
    } else if (session.job) {
      await store.remove(outboxKey(session.scope,session.entryId)).catch(() => {});
      session.job = null;
      await this.#ui.pending();
    }
    session.draft = next;
    session.base = latest;
    this.#setFields();
    this.#changed();
    $('draft-status').textContent = merge ? 'Sprawdź połączone zmiany i zapisz' : 'Wczytano nowszą wersję';
    field('title').focus({preventScroll:true});
  }

  async action(name, node) {
    const session = this.#session;
    if (!session || session.busy) return;
    const value = node.dataset.value;
    switch (name) {
      case 'close-editor': await this.close(); break;
      case 'editor-close-force': this.#pendingSave = Promise.resolve(); this.#close(session); break;
      case 'date-choice':
        this.#dateFields(value,true); this.#changed(); break;
      case 'recent-subject':
        field('subject').value = value; session.draft.subject = value; this.#dateFields(); this.#changed(); field('title').focus(); break;
      case 'choose-files': $('entry-file-input').click(); break;
      case 'take-photo': $('entry-camera-input').click(); break;
      case 'remove-asset':
        session.draft.assets.splice(Number(value),1); this.#drawAssets(); this.#changed();
        $('entry-files').querySelector('[data-action="choose-files"]').focus({preventScroll:true}); break;
      case 'editor-save-duplicate': await this.submit(true); break;
      case 'editor-merge': await this.#replaceDraft(true); break;
      case 'editor-use-latest': await this.#replaceDraft(false); break;
      case 'editor-save-as-new': await this.#replaceDraft(false,true); break;
      case 'editor-view-existing':
        if (session.latest) { await this.close(); this.#ui.go({view:'entry',id:session.latest.id}); }
        break;
    }
  }

  async sync(manual = false) {
    const {state} = this.#ui;
    if (this.#queueRunning || this.#session || state.repo?.demo || !state.board || !navigator.onLine) return;
    const {id:board} = state.board;
    const repo = state.repo;
    const scope = this.#ui.scope();
    const work = async () => {
      const jobs = await store.list(scope + ':outbox:');
      for (const job of jobs.sort((a,b) => a.queueTime-b.queueTime)) {
        if (job.state !== 'queued' || this.#session || scope !== this.#ui.scope()) continue;
        try {
          const response = await repo.save(board,job);
          if (response.state === 'ok') {
            await store.remove(outboxKey(scope,job.entry));
            if (scope === this.#ui.scope()) {
              await this.#ui.pending();
              if (scope === this.#ui.scope()) this.#ui.afterSave(response.entry, Boolean(job.base),job.repeat);
            }
          } else await this.#reviewQueue(job,response);
        } catch (error) {
          if (error.transient) { if (manual) this.#ui.say(explain(error)); break; }
          await this.#reviewQueue(job,{state:'error', message:explain(error)});
        }
      }
    };
    this.#queueRunning = true;
    try { await (navigator.locks ? navigator.locks.request(scope + ':sync',work) : work()); }
    catch (error) { if (manual) this.#ui.say(explain(error)); }
    finally { this.#queueRunning = false; }
  }
}
