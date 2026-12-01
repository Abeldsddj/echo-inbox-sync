import {test,expect} from 'vitest';
import {computeSuggestedPath} from '../src/background/download_router';
import {defaults} from '../src/shared/storage';
const ctx = {courseCode:'MGMT7250',courseId:'1',lectureKey:'a',dateISO:'2026-08-18',title:'Seminar',tabId:42,
  token:'test',registeredAt:1,expiresAt:30001,ext:'txt' as const};
const item = {url:'https://au.echo360.net.au/demo',filename:'caption.txt'};
test('matching and save modes',() => {
  expect(computeSuggestedPath(item,ctx,defaults,new Set(),10)).toBe('_echo_inbox_staging/MGMT7250/2026-08-18_MGMT7250_Seminar.txt');
  expect(computeSuggestedPath({...item,filename:'a.vtt'},ctx,{...defaults,mode:'direct'},new Set(),10)).toBe('inbox/MGMT7250/2026-08-18_MGMT7250_Seminar.vtt');
});
test('only valid pending and transcript sources',() => {
  expect(computeSuggestedPath(item,undefined,defaults,new Set(),10)).toBeNull();
  expect(computeSuggestedPath(item,ctx,defaults,new Set(),30001)).toBeNull();
  for (const filename of ['report.pdf','syllabus.txt']) {
    expect(computeSuggestedPath({filename,url:'https://example.com'},ctx,defaults,new Set(),10)).toBeNull();
  }
  expect(computeSuggestedPath({filename:'a.txt',url:'blob:null/id'},ctx,defaults,new Set(),10,[42])).toBeTruthy();
  expect(computeSuggestedPath({filename:'a.txt',url:'blob:null/id'},ctx,defaults,new Set(),10,[])).toBeNull();
});
