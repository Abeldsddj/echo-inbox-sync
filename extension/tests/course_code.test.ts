import {test,expect} from 'vitest';
import {extractCourseCodeFromText,resolveCourseCode} from '../src/background/course_code';
test.each([['MGMT7250','MGMT7250'],['IS5540','IS5540'],['COMP2400_2026_S2','COMP2400'],['MGMT 7250','MGMT7250'],
  ['IS-5540','IS5540'],['BUSN-7008A','BUSN7008A'],['MGMT7250_Seminar-transcript.txt','MGMT7250']])('extract %s',(raw,want) => {
  expect(extractCourseCodeFromText(raw)).toBe(want);
});
test('source priority and fallback',() => {
  expect(resolveCourseCode({canvasCourseCode:'IS5540',echoTitle:'COMP2400'})).toBe('IS5540');
  expect(resolveCourseCode({courseName:'文/学'.repeat(30)})).toBe('文学'.repeat(16));
  expect(resolveCourseCode({})).toBe('UNKNOWN');
});
