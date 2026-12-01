import {test,expect} from 'vitest';
import {detectEchoPageKind,scanLectureRows,findTranscriptsToggleButton} from '../src/content/echo_dom';
import {fixture} from './dom_fixture';
test.each([['list','course_list'],['player','player'],['no-download','player'],['menu','player'],['login','login']])('detects %s',(name,kind) => {
  expect(detectEchoPageKind(fixture(name))).toBe(kind);
});
test('extract dates, titles and stable keys',() => {
  const rows = scanLectureRows(fixture('list'),{referenceDate:new Date(2026,9,1),courseTitle:'2026'});
  expect(rows[0]).toMatchObject({lectureKey:'12345678-1234-1234-1234-123456789abc',title:'Seminar',dateISO:'2026-08-18'});
  expect(rows[1]).toMatchObject({lectureKey:'2026-08-19|Discussion|1',title:'Discussion',dateISO:'2026-08-19'});
  expect(findTranscriptsToggleButton(fixture('player'))?.getAttribute('aria-label')).toBe('Transcripts');
});
