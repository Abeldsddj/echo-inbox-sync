import {test,expect} from 'vitest';
import {sanitizeFilenameSegment,buildNormalizedFilename} from '../src/shared/filename';
test.each([['.a../b\\c:*?"<>|\x07  d_','abc_d'],['CON','CON_'],['com1','com1_'],['...','Recording'],
  ['长'.repeat(100),'长'.repeat(80)]])('filename %s',(raw,want) => expect(sanitizeFilenameSegment(raw)).toBe(want));
test('collision suffixes',() => {
  const meta = {dateISO:'2026-08-18',courseCode:'MGMT7250',title:'Seminar'};
  const first = buildNormalizedFilename(meta,'txt'), names = new Set([first]);
  const next = buildNormalizedFilename(meta,'txt',names);
  expect(next).toBe('2026-08-18_MGMT7250_Seminar_2.txt');
  names.add(next);
  expect(buildNormalizedFilename(meta,'txt',names)).toMatch(/_3\.txt$/);
});
