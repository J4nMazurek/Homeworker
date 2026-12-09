import assert from 'node:assert/strict';
import test from 'node:test';
import {SUBJECTS, calendarFile, dateMatches, entryGroup, matchesEntry, monthGrid, normalizeEntry, readLegacySubject,
  warsawTime} from '../model.js';

const row = {id:'sample', subject:'polski', title:'Język i środki stylistyczne', description:'Lektura',
  actionable:true, date_mode:'exact', due_start:'2026-12-10', due_end:'2026-12-10', status:'open'};

test('only the fixed subjects are offered and previous labels can be kept', () => {
  assert.deepEqual(SUBJECTS, [
    'angielski','biologia','chemia','edukacja zdrowotna','edukacja obywatelska','polski','francuski',
    'hiszpański','historia','geografia','fizyka','wychowanie fizyczne','matematyka',
  ]);
  assert.equal(readLegacySubject('Język angielski'),'angielski');
  assert.equal(readLegacySubject('WF'),'wychowanie fizyczne');
  assert.equal(normalizeEntry({...row,subject:'Informatyka'}).legacy_subject,'Informatyka');
  assert.equal(normalizeEntry({...row,subject:'Informatyka'}).subject,null);
});

test('overdue personal tasks stay open and approximate deadlines match calendar days', () => {
  assert.equal(entryGroup(row,'2026-12-11',false),'overdue');
  assert.equal(entryGroup(row,'2026-12-11',true),'logged');
  assert.equal(entryGroup({...row,actionable:false},'2026-12-11',false),'logged');
  const week = {...row,date_mode:'week',due_start:'2026-12-07',due_end:'2026-12-13'};
  assert.equal(entryGroup(week,'2026-12-09',false),'week');
  assert.equal(dateMatches(week,'2026-12-09'),true);
  assert.equal(dateMatches(week,'2026-12-14'),false);
  assert.equal(monthGrid('2021-02').length,28);
});

test('search accepts unaccented words across fields in either order', () => {
  assert.equal(matchesEntry(row,{q:'polski jezyk srodki'}),true);
  assert.equal(matchesEntry(row,{q:'srodki jezyk polski'}),true);
  assert.equal(matchesEntry(row,{q:'fizyka jezyk'}),false);
});

test('legacy attachments survive repeat normalization without duplication', () => {
  const original = {...row,photos:['12345678-0000-0000-0000-123456789012.jpg']};
  assert.equal(normalizeEntry(normalizeEntry(original)).attachments.length,1);
});

test('calendar export preserves dates and timed events in Warsaw and escapes notes', () => {
  assert.equal(new Date(warsawTime('2026-12-09','09:00')).toISOString(),'2026-12-09T08:00:00.000Z');
  assert.equal(new Date(warsawTime('2026-07-09','09:00')).toISOString(),'2026-07-09T07:00:00.000Z');
  const ical = calendarFile([{...row,event_on:'2026-12-09',event_time:'09:00',description:'Dział, ćw. 1\nStr. 82'}],{minutes:30});
  assert.match(ical,/DTSTART:20261209T080000Z/);
  assert.match(ical,/DTSTART;VALUE=DATE:20261210\r\nDTEND;VALUE=DATE:20261211/);
  assert.ok(ical.includes('Dział\\, ćw. 1\\nStr. 82'));
  assert.match(ical,/TRIGGER:-PT30M/);
});
