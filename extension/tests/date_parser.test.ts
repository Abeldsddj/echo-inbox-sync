import {test,expect} from 'vitest';
import {parseLectureDate,inferYearFromText} from '../src/shared/date_parser';
test.each([['July 28, 2026','2026-07-28'],['Jul 28, 2026','2026-07-28'],['28 July 2026','2026-07-28'],
  ['周二 18, 8月','2026-08-18'],['2026年8月18日','2026-08-18'],['8月18日','2026-08-18'],['2026-08-18','2026-08-18'],
  ['18/08/2026','2026-08-18'],['12月20日','2025-12-20'],['2026-02-30',null],['garbage',null]])('date %s',(raw,want) => {
  expect(parseLectureDate(raw!,{referenceDate:new Date(2026,8,1)})).toBe(want);
});
test('explicit academic year',() => {
  const fallbackYear = inferYearFromText('Synthetic course, 2025')!;
  expect(parseLectureDate('8月18日',{fallbackYear})).toBe('2025-08-18');
});
