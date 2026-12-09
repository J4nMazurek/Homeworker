export const SUBJECTS = [
  'angielski', 'biologia', 'chemia', 'edukacja zdrowotna', 'edukacja obywatelska',
  'polski', 'francuski', 'hiszpański', 'historia', 'geografia', 'fizyka',
  'wychowanie fizyczne', 'matematyka',
];

export const ACTIVITY = {
  other: 'Wpis', homework: 'Praca domowa', quiz: 'Kartkówka', test: 'Sprawdzian',
  reading: 'Lektura', project: 'Projekt', presentation: 'Prezentacja', lesson: 'Notatka z lekcji',
  announcement: 'Ogłoszenie', event: 'Wydarzenie', change: 'Zmiana zajęć',
};

export const CONFIDENCE = {confirmed: 'Potwierdzone', likely: 'Zapowiedź', uncertain: 'Do potwierdzenia'};
export const ROLES = {owner: 'Opiekun', editor: 'Może dodawać i edytować', viewer: 'Tylko odczyt'};
export const WEEKDAYS = ['Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota', 'Niedziela'];
export const WEEK_SHORT = ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd'];
export const CHANGE = {
  added: 'Dodano', edited: 'Zmieniono', due: 'Zmieniono termin', cancelled: 'Odwołano',
  deleted: 'Przeniesiono do kosza', restored: 'Przywrócono z kosza', version: 'Przywrócono treść',
};

const zone = 'Europe/Warsaw';
const isoDay = new Intl.DateTimeFormat('sv-SE', {timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'});
const longDay = new Intl.DateTimeFormat('pl-PL', {timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long'});
const shortDay = new Intl.DateTimeFormat('pl-PL', {timeZone: 'UTC', day: 'numeric', month: 'short'});
const fullDay = new Intl.DateTimeFormat('pl-PL', {timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric'});
const monthFormat = new Intl.DateTimeFormat('pl-PL', {timeZone: 'UTC', month: 'long', year: 'numeric'});
const stamp = new Intl.DateTimeFormat('pl-PL', {timeZone: zone, dateStyle: 'medium', timeStyle: 'short'});
const collator = new Intl.Collator('pl');

export const cap = (value) => {
  const word = String(value ?? '');
  return word.charAt(0).toLocaleUpperCase('pl') + word.slice(1);
};
export const today = () => isoDay.format(new Date());
export const ms = (date) => Date.parse(date + 'T12:00:00Z');
export const validDay = (date) => /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') &&
  date >= '1900-01-01' && date <= '9998-12-31' && Number.isFinite(ms(date)) &&
  new Date(ms(date)).toISOString().slice(0, 10) === date;
export const shift = (date, days) => new Date(ms(date) + days * 86400000).toISOString().slice(0, 10);
export const weekday = (date) => (new Date(ms(date)).getUTCDay() + 6) % 7;
export const monday = (date) => shift(date, -weekday(date));
export const dayLabel = (date) => validDay(date) ? cap(longDay.format(ms(date))) : '';
export const shortDate = (date) => validDay(date) ? shortDay.format(ms(date)) : '';
export const fullDate = (date) => validDay(date) ? fullDay.format(ms(date)) : '';
export const dateStamp = (value) => value && Number.isFinite(Date.parse(value)) ? stamp.format(new Date(value)) : '';
export const monthLabel = (month) => cap(monthFormat.format(ms(month + '-01')));
export const editRole = (role) => role === 'owner' || role === 'editor';
export const firstDay = (date) => date.slice(0, 7) + '-01';
export const isoId = (id) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id ?? '');
export const id = () => globalThis.crypto.randomUUID();

export function moveMonth(month, step) {
  const date = new Date(ms(month + '-01'));
  date.setUTCMonth(date.getUTCMonth() + step);
  return date.toISOString().slice(0, 7);
}

export function monthGrid(month) {
  const start = month + '-01';
  const days = Number(shift(moveMonth(month, 1) + '-01', -1).slice(-2));
  const first = monday(start);
  return Array.from({length: Math.ceil((weekday(start) + days) / 7) * 7}, (_, i) => shift(first, i));
}

export function fold(value = '') {
  return String(value).toLocaleLowerCase('pl').replace(/ł/g, 'l').normalize('NFD')
    .replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

export function readLegacySubject(value) {
  const key = fold(value).replace(/^jezyk /, '');
  if (key === 'wf' || key === 'w f') return 'wychowanie fizyczne';
  if (key === 'wos' || key === 'wiedza o spoleczenstwie') return 'edukacja obywatelska';
  return SUBJECTS.find((subject) => fold(subject) === key) || null;
}

export function normalizeEntry(raw) {
  const subject = readLegacySubject(raw.subject);
  const attachments = Array.isArray(raw.attachments) ? raw.attachments.filter((file) => file && typeof file.path === 'string') : [];
  return {
    actionable: true, status: 'open', revision: 1, certainty: 'uncertain', description: '',
    ...raw,
    subject,
    legacy_subject: raw.legacy_subject || (!subject ? raw.subject : '') || '',
    kind: Object.hasOwn(ACTIVITY, raw.kind) ? raw.kind : 'other',
    checkpoints: Array.isArray(raw.checkpoints) ? raw.checkpoints.filter((value) => typeof value === 'string') : [],
    attachments: [
      ...attachments,
      ...(Array.isArray(raw.photos) ? raw.photos : []).filter((name) =>
        typeof name === 'string' && (/^[0-9a-f-]{36}\.jpg$/.test(name) || name.startsWith('data:image/jpeg;base64,')) &&
          !attachments.some((file) => file.bucket === 'hw-photos' && file.path === name),
      ).map((name, i) => ({
        id: 'legacy-' + i, bucket: 'hw-photos', path: name, name: 'Zdjęcie ' + (i + 1), type: 'image/jpeg', caption: '',
      })),
    ],
  };
}

export function safeLink(text) {
  try {
    const url = new URL(String(text ?? '').trim());
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    // An empty or incomplete link stays plain text.
  }
  return '';
}

export function detailsParts(value) {
  return String(value ?? '').split(/(https?:\/\/[^\s<>]+)/giu).map((text, i) => {
    if (i % 2 === 0) return {text};
    const base = text.replace(/[),.!?:;\]]+$/, '');
    return {text: base, url: safeLink(base), tail: text.slice(base.length)};
  });
}

export function dateText(entry, day = today()) {
  if (entry.date_mode === 'exact' && validDay(entry.due_start)) {
    const date = entry.due_start;
    const relative = date === day ? 'Dzisiaj' : date === shift(day, 1) ? 'Jutro' : '';
    return [relative, date.slice(0, 4) === day.slice(0, 4) ? shortDate(date) : fullDate(date)].filter(Boolean).join(', ');
  }
  if (entry.date_mode === 'week' && validDay(entry.due_start) && validDay(entry.due_end)) {
    const yearNeeded = entry.due_end.slice(0, 4) !== day.slice(0, 4) || entry.due_start.slice(0, 4) !== entry.due_end.slice(0, 4);
    const label = yearNeeded ? fullDate : shortDate;
    return label(entry.due_start) + ' – ' + label(entry.due_end);
  }
  return entry.actionable ? 'Termin do ustalenia' : '';
}

const labelOrder = ['overdue', 'today', 'tomorrow', 'week', 'later', 'unknown', 'logged'];
export const GROUP_LABEL = {
  overdue: 'Po terminie', today: 'Dzisiaj', tomorrow: 'Jutro', week: 'W tym tygodniu',
  later: 'Później', unknown: 'Termin do ustalenia', logged: 'Ostatnio zapisane',
};

export function entryGroup(entry, day, completed) {
  if (entry.status === 'cancelled') return 'logged';
  if (entry.date_mode !== 'unknown' && validDay(entry.due_end)) {
    if (entry.due_end < day) return entry.actionable && !completed ? 'overdue' : 'logged';
    if (entry.date_mode === 'week') return entry.due_start <= shift(monday(day), 6) ? 'week' : 'later';
    if (entry.due_start === day) return 'today';
    if (entry.due_start === shift(day, 1)) return 'tomorrow';
    return entry.due_start <= shift(monday(day), 6) ? 'week' : 'later';
  }
  if (!entry.actionable && validDay(entry.event_on)) {
    if (entry.event_on < day) return 'logged';
    if (entry.event_on === day) return 'today';
    if (entry.event_on === shift(day, 1)) return 'tomorrow';
    return entry.event_on <= shift(monday(day), 6) ? 'week' : 'later';
  }
  return !entry.actionable ? 'logged' : 'unknown';
}

export function arrange(entries, day, done) {
  const result = new Map(labelOrder.map((group) => [group, []]));
  for (const entry of entries) result.get(entryGroup(entry, day, done.has(entry.id))).push(entry);
  for (const [group, list] of result) {
    list.sort((a, b) => Number(done.has(a.id)) - Number(done.has(b.id)) ||
      (group === 'logged'
        ? b.updated_at.localeCompare(a.updated_at)
        : (a.due_start || a.event_on || '9999').localeCompare(b.due_start || b.event_on || '9999')) ||
      collator.compare(a.title, b.title));
  }
  return [...result].filter(([, list]) => list.length);
}

export function dateMatches(entry, start, end = start) {
  return Boolean((entry.due_start && entry.due_start <= end && entry.due_end >= start) ||
    (entry.event_on && entry.event_on >= start && entry.event_on <= end));
}

export function matchesEntry(entry, {subject, kind, certainty, q, from, to}) {
  if ((subject && entry.subject !== subject) || (kind && entry.kind !== kind) ||
    (certainty && entry.certainty !== certainty) || (from && !dateMatches(entry, from, to || from))) return false;
  const words = fold(q).split(' ').filter(Boolean);
  if (!words.length) return true;
  const text = fold([entry.subject, entry.legacy_subject, entry.title, entry.description,
    ACTIVITY[entry.kind], CONFIDENCE[entry.certainty]].filter(Boolean).join(' '));
  return words.every((word) => text.includes(word));
}

export function nextLesson(schedule, subject, day = today()) {
  const slots = schedule.filter((slot) => slot.subject === subject);
  for (let offset = 1; offset <= 7 && slots.length; offset++) {
    const date = shift(day, offset);
    if (slots.some((slot) => slot.weekday === weekday(date) + 1)) return date;
  }
  return '';
}

export function sampleEntries(day = today()) {
  const add = (n, fields) => ({
    id: 'demo-' + n, description: '', certainty: 'confirmed', status: 'open', actionable: true, revision: 1,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(), date_mode: 'exact',
    deleted: false, attachments: [], photos: [], actor: 'Przykładowa klasa', ...fields,
    due_end: fields.due_end ?? fields.due_start ?? null,
  });
  return [
    add(4, {subject: 'chemia', kind: 'homework', title: 'Uzupełnij notatki z reakcji', due_start: day}),
    add(1, {subject: 'polski', kind: 'homework', title: 'Zadania 1–5, str. 126', description: 'Zeszyt ćwiczeń.', due_start: shift(day, 1)}),
    add(0, {subject: 'matematyka', kind: 'test', title: 'Funkcje wykładnicze i logarytmy',
      description: 'Cały dział, bez zadań z parametrem.', due_start: shift(day, 1)}),
    add(2, {subject: 'francuski', kind: 'quiz', title: 'Passé composé', certainty: 'likely',
      date_mode: 'week', due_start: shift(monday(day), 7), due_end: shift(monday(day), 13)}),
    add(3, {subject: 'polski', kind: 'reading', title: 'Potop', date_mode: 'unknown', certainty: 'uncertain'}),
    add(5, {subject: 'historia', kind: 'lesson', title: 'Powtórka z dwudziestolecia',
      description: 'Mapa pojęć jest w zeszycie.', date_mode: 'unknown', event_on: shift(day, -1), actionable: false}),
  ];
}

const icalText = (value) => String(value ?? '').replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n')
  .replace(/,/g, '\\,').replace(/;/g, '\\;');
const icalDate = (value) => value.replaceAll('-', '');
const icalStamp = (value) => new Date(value).toISOString().replace(/[-:]|\.\d{3}/g, '');
const timeParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function warsawTime(day, time) {
  const desired = Date.parse(day + 'T' + time.slice(0, 5) + ':00Z');
  let value = desired;
  for (let i = 0; i < 3; i++) {
    const part = Object.fromEntries(timeParts.formatToParts(value).map(({type, value: text}) => [type, text]));
    const local = Date.parse(part.year + '-' + part.month + '-' + part.day + 'T' + part.hour + ':' + part.minute + ':00Z');
    if (local === desired) return value;
    value += desired - local;
  }
  return NaN;
}

function foldLine(line) {
  let result = '';
  let bytes = 0;
  const encoder = new TextEncoder();
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (bytes + size > 75) {
      result += '\r\n ';
      bytes = 1;
    }
    result += character;
    bytes += size;
  }
  return result;
}

export function calendarFile(entries, {board, minutes = 0, schedule = []} = {}) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Homeworker//Plan klasy//PL',
    'CALSCALE:GREGORIAN', 'X-WR-CALNAME:' + icalText(board?.name || 'Homeworker')];
  const created = icalStamp(new Date());
  for (const entry of entries) {
    if (entry.deleted || entry.status === 'cancelled') continue;
    const dates = [];
    if (validDay(entry.event_on)) dates.push({day:entry.event_on,time:entry.event_time,suffix:'-event'});
    if (validDay(entry.due_start) && (entry.event_on !== entry.due_start || entry.date_mode === 'week')) {
      dates.push({day:entry.due_start,end:entry.due_end,approx:entry.date_mode === 'week',suffix:'-due'});
    }
    for (const date of dates) {
      const time = date.time ? warsawTime(date.day,date.time) : NaN;
      const title = [cap(entry.subject), entry.title].filter(Boolean).join(' · ');
      lines.push('BEGIN:VEVENT', 'UID:' + entry.id + date.suffix + '@homeworker', 'DTSTAMP:' + created,
        'SUMMARY:' + icalText(dates.length > 1 && date.suffix === '-due' ? title + ' (termin)' : title));
      if (Number.isFinite(time)) lines.push('DTSTART:' + icalStamp(time));
      else lines.push('DTSTART;VALUE=DATE:' + icalDate(date.day),
        'DTEND;VALUE=DATE:' + icalDate(shift(date.approx && validDay(date.end) ? date.end : date.day, 1)));
      const description = [date.approx ? 'Orientacyjny termin. ' + dateText(entry) : '',
        entry.description,safeLink(entry.url)].filter(Boolean).join('\n');
      if (description) lines.push('DESCRIPTION:' + icalText(description));
      if (entry.certainty !== 'confirmed' || date.approx) lines.push('STATUS:TENTATIVE');
      if (minutes > 0) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT' + minutes + 'M',
        'DESCRIPTION:' + icalText(entry.title), 'END:VALARM');
      lines.push('END:VEVENT');
    }
  }
  for (const slot of schedule) {
    const day = today();
    const date = shift(day, (slot.weekday - 1 - weekday(day) + 7) % 7);
    lines.push('BEGIN:VEVENT', 'UID:' + slot.id + '@homeworker-plan', 'DTSTAMP:' + created,
      'SUMMARY:' + icalText(cap(slot.subject)), 'DTSTART;TZID=Europe/Warsaw:' + icalDate(date) + 'T' + slot.start_time.replaceAll(':', '').slice(0, 4) + '00',
      'DTEND;TZID=Europe/Warsaw:' + icalDate(date) + 'T' + slot.end_time.replaceAll(':', '').slice(0, 4) + '00',
      'RRULE:FREQ=WEEKLY', 'LOCATION:' + icalText(slot.place), 'END:VEVENT');
  }
  if (schedule.length) lines.splice(5, 0,
    'BEGIN:VTIMEZONE', 'TZID:Europe/Warsaw', 'BEGIN:DAYLIGHT', 'DTSTART:19960331T020000',
    'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'DTSTART:19961027T030000', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100',
    'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD', 'END:VTIMEZONE');
  return lines.concat('END:VCALENDAR', '').map(foldLine).join('\r\n');
}
