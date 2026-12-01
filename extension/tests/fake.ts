import { vi } from 'vitest';
import type { Browser } from '../src/shared/browser';
import type { DiscoveredCourse, DiscoveredLecture } from '../src/shared/types';
export function fakeArea() {
  const data: Record<string, unknown> = {};
  return {
    get:vi.fn(async (key:string) => structuredClone({[key]:data[key]})),
    set:vi.fn(async (items:Record<string, unknown>) => { Object.assign(data,structuredClone(items)); })
  };
}
function event() {
  const handlers: Function[] = [];
  return {addListener:(fn:Function) => handlers.push(fn), emit:(...args:unknown[]) => handlers.map(fn => fn(...args))};
}
export function fakeBrowser() {
  let id = 100;
  const api = {
    storage:{local:fakeArea(),session:fakeArea()},
    tabs:{create:vi.fn(async () => ({id:id++})),update:vi.fn(async () => ({})),remove:vi.fn(async () => {}),
      query:vi.fn(async ():Promise<{id:number}[]> => []),sendMessage:vi.fn(async () => ({ok:true})),
      onUpdated:event(),onRemoved:event()},
    runtime:{sendMessage:vi.fn(async () => ({ok:true})),onMessage:event()},
    alarms:{create:vi.fn(async () => {}),onAlarm:event()},
    action:{setBadgeText:vi.fn(async () => {}),setBadgeBackgroundColor:vi.fn(async () => {})},
    downloads:{onDeterminingFilename:event(),onChanged:event()}
  };
  return api;
}
export const course = (courseId = '1',courseCode = 'MGMT7250'): DiscoveredCourse => ({
  courseId, courseCode, courseName:'Synthetic Seminar',ltiUrl:'https://canvas.anu.edu.au/courses/'+courseId+'/external_tools/1'
});
export const lecture = (lectureKey = 'one'): DiscoveredLecture => ({
  lectureKey,title:'Seminar',dateRaw:'18 August 2026',dateISO:'2026-08-18',url:'https://echo360.org/lesson/'+lectureKey
});
export const popupSender = {url:'chrome-extension://fixture/src/ui/popup.html'};
export const echoSender = {url:'https://echo360.org/lesson/one', tab:{id:100}};
