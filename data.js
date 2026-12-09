import {SUBJECTS, canComplete, dateMatches, fold, id, isoId, matchesEntry, monday, readLegacySubject, sampleEntries, shift} from './model.js';

const DATABASE = 'homeworker-v2';
let opening;
function openDatabase() {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('records');
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        opening = null;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  }).catch((error) => { opening = null; throw error; });
  return opening;
}

async function transaction(mode, action) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('records', mode);
    const request = action(tx.objectStore('records'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = tx.onerror = () => reject(tx.error || request.error || new Error('Zapis na urządzeniu jest niedostępny.'));
  });
}

export const store = {
  get: (key) => transaction('readonly', (records) => records.get(key)),
  put: (key, value) => transaction('readwrite', (records) => records.put(value, key)),
  remove: (key) => transaction('readwrite', (records) => records.delete(key)),
  list: (prefix) => transaction('readonly', (records) => records.getAll(IDBKeyRange.bound(prefix, prefix + '\uffff'))),
  keys: (prefix) => transaction('readonly', (records) => records.getAllKeys(IDBKeyRange.bound(prefix,prefix + '\uffff'))),
};

export function legacyRead(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

export class RequestError extends Error {
  constructor(code, message, transient = false) {
    super(message);
    this.code = code;
    this.transient = transient;
  }
}

const ERRORS = {
  HW_ACCESS: 'Wpis lub plik jest niedostępny.',
  HW_LIMIT: 'Osiągnięto limit tej czynności. Spróbuj później.',
  HW_INVALID: 'Sprawdź dane i spróbuj ponownie.',
  HW_ATTACHMENT: 'Sprawdź listę załączników. Co najmniej jeden plik jest niedostępny.',
  HW_SETUP: 'Publiczna tablica wymaga konfiguracji w Supabase.',
  HW_NETWORK: 'Nie udało się połączyć. Sprawdź internet i spróbuj ponownie.',
  HW_SERVER: 'Usługa klasy chwilowo nie odpowiada.',
  HW_STORAGE: 'Zapis na tym urządzeniu jest niedostępny. Sprawdź ilość wolnego miejsca lub ustawienia przeglądarki.',
};

export function explain(error) {
  if (error instanceof RequestError) return error.message;
  if (['QuotaExceededError', 'InvalidStateError', 'AbortError', 'SecurityError', 'UnknownError']
    .includes(error?.name)) return ERRORS.HW_STORAGE;
  return error?.message || 'Coś poszło nie tak. Spróbuj ponownie.';
}

function issue(code, transient = false) {
  return new RequestError(code, ERRORS[code], transient);
}

export function deployment() {
  const {supabaseUrl, publishableKey} = globalThis.HOMEWORKER_CONFIG ?? {};
  try {
    const url = new URL(supabaseUrl);
    const local = ['127.0.0.1', 'localhost'].includes(url.hostname);
    let legacy = false;
    if (typeof publishableKey !== 'string') return null;
    if (publishableKey.startsWith('eyJ')) {
      const payload = JSON.parse(atob(publishableKey.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      legacy = payload.role === 'anon';
    }
    if ((!legacy && !/^sb_publishable_[\w-]+$/.test(publishableKey)) ||
      !(url.protocol === 'https:' || (local && url.protocol === 'http:')) ||
      url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null;
    return {url: url.origin, key: publishableKey, legacy};
  } catch {
    return null;
  }
}

export const DEMO_BOARD = {id: 'demo', name: 'Plan klasy'};
const demoKey = 'demo:state';
let demoWrite = Promise.resolve();

function demoDefault() {
  const oldRows = legacyRead('hw-demo-rows', null);
  const oldHistory = legacyRead('hw-demo-history', []);
  const rows = Array.isArray(oldRows) ? oldRows.filter((row) => row?.id && row?.title).map((row) => ({
    ...row, legacy_subject: !readLegacySubject(row.subject) ? row.subject : undefined,
    subject: readLegacySubject(row.subject), actionable: true, status: 'open', revision: 1,
  })) : [];
  return {rows, history: Array.isArray(oldHistory) ? oldHistory : [], activity: [], files: {},
    revision: 1, receipts: {}, seeded: Array.isArray(oldRows)};
}

async function demoData(strict = false) {
  let state;
  try { state = await store.get(demoKey); } catch (error) { if (strict) throw error; }
  const data = state ?? demoDefault();
  if (!data.seeded) data.rows = sampleEntries();
  data.comments ??= [
    {id:2, assignment_id:'demo-1', body:'Mówiła też, żeby zrobić trzecie z następnej strony.', created_at:new Date().toISOString()},
    {id:1, assignment_id:'demo-1', body:'Dzięki za numer strony!', created_at:new Date(Date.now() - 600000).toISOString()},
  ].filter((comment) => data.rows.some((entry) => entry.id === comment.assignment_id));
  data.votes ??= {'demo-1':{a:1,b:1,c:1,d:1,e:-1},'demo-0':{a:1,b:1,c:-1},'demo-4':{a:1,b:1}};
  return data;
}

export async function browserVoter() {
  const key = 'board:voter';
  const get = async () => {
    try {
      const saved = await store.get(key);
      if (isoId(saved)) return saved;
      const token = id();
      await store.put(key,token);
      return token;
    } catch {
      const saved = legacyRead(key,'');
      if (isoId(saved)) return saved;
      const token = id();
      try { localStorage.setItem(key,JSON.stringify(token)); } catch { /* Storage is optional for browsing. */ }
      return token;
    }
  };
  return navigator.locks ? navigator.locks.request(key,get) : get();
}

function mutation(action) {
  const task = demoWrite.then(async () => {
    const data = await demoData(true);
    const result = await action(data);
    data.revision++;
    data.seeded = true;
    await store.put(demoKey, data);
    return result;
  });
  demoWrite = task.catch(() => {});
  return task;
}

function nextNumber(list) {
  return Math.max(Date.now(), Number(list[0]?.id || 0) + 1);
}

function snapshot(data, entry, code, prior) {
  if (prior) data.history.unshift({id: nextNumber(data.history), assignment_id: entry.id, changed_at: entry.updated_at,
    snapshot: prior});
  data.activity.unshift({id: nextNumber(data.activity), assignment_id: entry.id, code,
    changed_at: entry.updated_at});
}

function updateDemo(data, entry, changes, code) {
  const changed = {...entry, ...changes, revision: entry.revision + 1, updated_at: new Date().toISOString()};
  data.rows = data.rows.map((row) => row.id === entry.id ? changed : row);
  snapshot(data, changed, code, entry);
  return changed;
}

function remembered(data, request, entry) {
  if (data.receipts[request] !== entry) return null;
  return {state: 'ok', entry: data.rows.find((row) => row.id === entry)};
}

export class DemoRepository {
  demo = true;
  namespace = 'demo';
  async info() { const data = await demoData(); return {...DEMO_BOARD, revision: data.revision}; }
  #social(data, entry) {
    const votes = data.votes[entry] || {};
    return {upvotes:Object.values(votes).filter((value) => value === 1).length,
      downvotes:Object.values(votes).filter((value) => value === -1).length, my_vote:votes[this.voter] || 0,
      comment_count:data.comments.filter((comment) => comment.assignment_id === entry && !comment.deleted).length};
  }
  async list(board, args) {
    const data = await demoData();
    const {view, day, offset = 0, limit = 40} = args;
    const rows = data.rows.filter((row) => {
      if (row.deleted !== (view === 'deleted')) return false;
      const last = [row.due_end, row.event_on].filter(Boolean).sort().at(-1);
      const recent = row.updated_at >= shift(day, -7);
      if (view === 'active' && !((canComplete(row) && row.status !== 'cancelled') || last >= day || recent)) return false;
      if (view === 'archive' && !(last < day || (!last && !canComplete(row) && !recent) || row.status === 'cancelled')) return false;
      if (args.scope === 'today' && !dateMatches(row,day)) return false;
      if (args.scope === 'tomorrow' && !dateMatches(row,shift(day,1))) return false;
      if (args.scope === 'week' && !dateMatches(row,day,shift(monday(day),6))) return false;
      if (args.scope === 'unknown' && (row.date_mode !== 'unknown' || row.event_on)) return false;
      return matchesEntry(row, args);
    });
    const reverse = ['archive', 'deleted', 'search'].includes(view);
    rows.sort((a, b) => (reverse ? b.updated_at.localeCompare(a.updated_at) : 0) ||
      (view === 'active' ? Number(!canComplete(a) || a.status === 'cancelled') - Number(!canComplete(b) || b.status === 'cancelled') : 0) ||
      (a.due_start || a.event_on || '9999').localeCompare(b.due_start || b.event_on || '9999') || a.id.localeCompare(b.id));
    return rows.slice(offset, offset + limit).map((row) => ({...row,...this.#social(data,row.id)}));
  }
  async entry(board, entry) {
    const data = await demoData();
    const row = data.rows.find((row) => row.id === entry);
    return row ? {...row,...this.#social(data,entry)} : null;
  }
  async versions(board, entry, before) {
    return (await demoData()).history.filter((version) => version.assignment_id === entry && (!before || version.id < before)).slice(0, 25);
  }
  async changes(board, before) {
    const {rows, activity} = await demoData();
    const byId = new Map(rows.map((row) => [row.id, row]));
    return activity.filter((change) => byId.has(change.assignment_id) && (!before || change.id < before)).slice(0, 30)
      .map((change) => ({...byId.get(change.assignment_id), ...change}));
  }
  async save(board, job) {
    return mutation((data) => {
      const saved = remembered(data, job.request, job.entry);
      if (saved) return saved;
      const previous = data.rows.find((row) => row.id === job.entry);
      if (!previous && job.revision != null) return {state: 'missing'};
      if (previous && (previous.deleted || previous.revision !== job.revision)) return {state: 'conflict', entry: previous};
      const payload = {...job.data, actionable:canComplete(job.data)};
      if (!SUBJECTS.includes(payload.subject)) throw issue('HW_INVALID');
      if (!previous && !job.duplicate) {
        const duplicate = data.rows.find((row) => !row.deleted && row.subject === payload.subject &&
          fold(row.title) === fold(payload.title) && (row.due_start ?? null) === payload.due_start &&
          (row.due_end ?? null) === payload.due_end &&
          (row.event_on ?? null) === payload.event_on);
        if (duplicate) return {state: 'duplicate', entry: duplicate};
      }
      for (const file of job.files) data.files[file.path] = file.blob;
      const time = new Date().toISOString();
      let entry;
      if (previous) {
        const moved = ['due_start', 'due_end', 'date_mode', 'event_on', 'event_time'].some((key) =>
          (payload[key] ?? null) !== (previous[key] ?? null));
        const code = previous.status !== payload.status && payload.status === 'cancelled' ? 'cancelled' : moved ? 'due' : 'edited';
        entry = updateDemo(data, previous, payload, code);
      } else {
        entry = {...payload, id: job.entry, revision: 1, deleted: false, created_at: time, updated_at: time};
        data.rows.unshift(entry);
        snapshot(data, entry, 'added');
        if (payload.date_mode === 'exact' && job.repeat > 1) {
          for (let i = 1; i < job.repeat; i++) {
            const copy = {...entry, id: id(), attachments: [], series_id: entry.id,
              due_start: shift(payload.due_start, i * 7), due_end: shift(payload.due_end, i * 7),
              event_on: payload.event_on ? shift(payload.event_on, i * 7) : null};
            data.rows.unshift(copy);
            snapshot(data, copy, 'added');
          }
          entry.series_id = entry.id;
        }
      }
      data.receipts[job.request] = entry.id;
      return {state: 'ok', entry};
    });
  }
  trash(board, entry, request, deleted) {
    return mutation((data) => {
      const saved = remembered(data, request, entry.id);
      if (saved) return saved;
      const latest = data.rows.find((row) => row.id === entry.id);
      if (!latest) return {state: 'missing'};
      if (latest.revision !== entry.revision) return {state: 'conflict', entry: latest};
      const updated = updateDemo(data, latest, {deleted, deleted_at: deleted ? new Date().toISOString() : null}, deleted ? 'deleted' : 'restored');
      data.receipts[request] = entry.id;
      return {state: 'ok', entry: updated};
    });
  }
  restore(board, entry, request, version) {
    return mutation((data) => {
      const saved = remembered(data, request, entry.id);
      if (saved) return saved;
      const latest = data.rows.find((row) => row.id === entry.id);
      const prior = data.history.find((row) => row.id === version && row.assignment_id === entry.id)?.snapshot;
      if (!latest || !prior) return {state: 'missing'};
      if (latest.revision !== entry.revision) return {state: 'conflict', entry: latest};
      const copy = {...prior, actionable:canComplete(prior), subject: readLegacySubject(prior.subject) || latest.subject,
        deleted: latest.deleted, deleted_at: latest.deleted_at, revision: latest.revision};
      const updated = updateDemo(data, latest, copy, 'version');
      data.receipts[request] = entry.id;
      return {state: 'ok', entry: updated};
    });
  }
  async attachment(board, asset) {
    if (asset.path.startsWith('data:image/jpeg;base64,')) return (await fetch(asset.path)).blob();
    const file = (await demoData()).files[asset.path];
    if (!file) throw issue('HW_ATTACHMENT');
    return file;
  }
  async comments(board, entry, before) {
    const data = await demoData();
    if (!data.rows.some((row) => row.id === entry && !row.deleted)) return [];
    return data.comments.filter((comment) => comment.assignment_id === entry && !comment.deleted &&
      (!before || comment.id < before)).slice(0,25);
  }
  addComment(board, entry, request, body) {
    return mutation((data) => {
      if (!data.rows.some((row) => row.id === entry && !row.deleted)) throw issue('HW_ACCESS');
      if (!body.trim() || body.length>1000) throw issue('HW_INVALID');
      const existing = data.comments.find((comment) => comment.request === request);
      if (existing) return existing;
      const posted = {id:nextNumber(data.comments), assignment_id:entry, request, body, created_at:new Date().toISOString()};
      data.comments.unshift(posted);
      return posted;
    });
  }
  deleteComment(board, entry, key) {
    return mutation((data) => {
      const comment = data.comments.find((item) => item.assignment_id === entry && item.id === key);
      if (comment) comment.deleted = true;
    });
  }
  vote(board, entry, value) {
    return mutation((data) => {
      if (!data.rows.some((row) => row.id === entry && !row.deleted)) throw issue('HW_ACCESS');
      const votes = data.votes[entry] ||= {};
      if (value) votes[this.voter] = value;
      else delete votes[this.voter];
      return this.#social(data,entry);
    });
  }
}

function classify(status, body) {
  const code = body?.message;
  if (Object.hasOwn(ERRORS, code)) return issue(code);
  if (body?.code === '42501' && /^permission denied for function/i.test(code || '')) return issue('HW_SETUP');
  if (status === 401) return issue('HW_SETUP');
  if (status === 403 || body?.code === '42501') return issue('HW_ACCESS');
  if (status === 404 || body?.code === 'PGRST202') return issue('HW_SETUP');
  if (status === 429) return issue('HW_LIMIT');
  if (status >= 500) return issue('HW_SERVER', true);
  if (status === 409 || body?.error === 'Duplicate' || body?.statusCode === '409') {
    return new RequestError('DUPLICATE_OBJECT', ERRORS.HW_ATTACHMENT);
  }
  return issue('HW_INVALID');
}

export class SharedRepository {
  demo = false;
  #config;
  constructor(config) {
    this.#config = config;
    this.namespace = 'class:' + config.url;
  }
  async #request(path, {method = 'GET', json, body, blob = false, headers} = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), body ? 45000 : 15000);
    try {
      const result = await fetch(this.#config.url + path, {method, signal: ctrl.signal, cache: 'no-store', credentials: 'omit',
        body: json === undefined ? body : JSON.stringify(json),
        headers: {apikey: this.#config.key,
          ...(this.#config.legacy ? {Authorization: 'Bearer ' + this.#config.key} : {}),
          ...(json !== undefined ? {'Content-Type': 'application/json'} : {}), ...headers}});
      if (!result.ok) throw classify(result.status, await result.json().catch(() => null));
      if (blob) return await result.blob();
      if (result.status === 204) return null;
      const content = await result.text();
      return content ? JSON.parse(content) : null;
    } catch (error) {
      if (error instanceof RequestError) throw error;
      if (error instanceof SyntaxError) throw issue('HW_SERVER', true);
      throw issue('HW_NETWORK', true);
    } finally { clearTimeout(timer); }
  }
  #rpc(name, data = {}) { return this.#request('/rest/v1/rpc/hw_' + name, {method: 'POST', json: data}); }
  info() { return this.#rpc('board_info'); }
  list(board, {view, day, from, to, subject, kind, certainty, q, offset, limit, scope}) {
    return this.#rpc('list', {p_board: board, p_view: view, p_day: day, p_from: from || null, p_to: to || null,
      p_subject: subject || null, p_kind: kind || null, p_certainty: certainty || null, p_q: q || null,
      p_offset: offset, p_limit: limit, p_scope: scope || null, p_voter:this.voter});
  }
  entry(board, entry) { return this.#rpc('get_entry', {p_board: board, p_entry: entry, p_voter:this.voter}); }
  versions(board, entry, before) { return this.#rpc('versions', {p_board: board, p_entry: entry, p_before: before || null}); }
  changes(board, before) { return this.#rpc('activity', {p_board: board, p_before: before || null}); }
  comments(board, entry, before) { return this.#rpc('list_comments', {p_board:board, p_entry:entry, p_before:before || null}); }
  addComment(board, entry, request, body) {
    return this.#rpc('add_comment', {p_board:board, p_entry:entry, p_request:request, p_body:body});
  }
  deleteComment(board, entry, comment) {
    return this.#rpc('delete_comment', {p_board:board, p_entry:entry, p_comment:comment});
  }
  vote(board, entry, value) {
    return this.#rpc('vote', {p_board:board, p_entry:entry, p_voter:this.voter, p_vote:value});
  }
  async save(board, job, progress) {
    for (const file of job.files) {
      progress?.(file.id);
      try {
        await this.#request('/storage/v1/object/hw-private/' + storagePath(file.path),
          {method:'POST', body:file.blob, headers:{'Content-Type':file.blob.type, 'x-upsert':'false', 'cache-control':'0'}});
      } catch (error) {
        if (error.code !== 'DUPLICATE_OBJECT') throw error;
      }
    }
    progress?.(null);
    return this.#rpc('save', {p_board: board, p_entry: job.entry, p_request: job.request, p_revision: job.revision,
      p_data: job.data, p_repeat: job.repeat, p_duplicate: job.duplicate});
  }
  trash(board, entry, request, deleted) {
    return this.#rpc('trash', {p_board: board, p_entry: entry.id, p_request: request, p_revision: entry.revision, p_deleted: deleted});
  }
  restore(board, entry, request, version) {
    return this.#rpc('restore', {p_board: board, p_entry: entry.id, p_request: request, p_revision: entry.revision, p_version: version});
  }
  attachment(board, asset) {
    const bucket = asset.bucket === 'hw-photos' ? 'hw-photos' : 'hw-private';
    return this.#request('/storage/v1/object/authenticated/' + bucket + '/' + storagePath(asset.path), {blob:true});
  }
}

function storagePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

export async function makeAttachment(file, board, entry) {
  if (file.size === 0) throw new Error('Plik jest pusty.');
  const fileId = id();
  const name = file.name.trim().slice(0, 180) || 'Załącznik';
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    if (file.size > 10 * 1024 * 1024) throw new Error('PDF może mieć do 10 MB.');
    if (await file.slice(0, 5).text() !== '%PDF-') throw new Error('Tego pliku PDF nie można odczytać.');
    return {id: fileId, path: board + '/' + entry + '/' + fileId + '.pdf', name, type: 'application/pdf',
      caption: '', blob: new Blob([file], {type: 'application/pdf'})};
  }
  if (file.size > 35 * 1024 * 1024) throw new Error('Zdjęcie może mieć do 35 MB przed zmniejszeniem.');
  let image;
  const url = URL.createObjectURL(file);
  try {
    image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 2600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d', {alpha: false});
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const encode = (quality) => new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    let blob = await encode(.91);
    if (blob?.size > 5 * 1024 * 1024) blob = await encode(.78);
    if (!blob) throw new Error();
    return {id: fileId, path: board + '/' + entry + '/' + fileId + '.jpg', type: 'image/jpeg', name, caption: '', blob};
  } catch {
    throw new Error('Tego zdjęcia nie można odczytać. Spróbuj pliku JPG lub PNG.');
  } finally { URL.revokeObjectURL(url); }
}
