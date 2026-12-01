import {test,expect,vi} from 'vitest';
import {Store} from '../src/shared/storage';
import {ScanQueue,progress} from '../src/background/scan_queue';
import {fakeBrowser,course,lecture} from './fake';
async function setup() {
  const api = fakeBrowser(), store = new Store(api.storage);
  let now = 0;
  const queue = new ScanQueue({storage:store,tabs:api.tabs,now:() => now,setTimer:vi.fn(),clearTimer:vi.fn()});
  await store.upsertDiscoveredCourses([course(),course('2','IS5540'),course('3','COMP2400')]);
  await store.setCourseEnabled('3',false);
  return {api,store,queue,clock:(ms:number) => {now+=ms;}};
}
test('cooldown, serial background tabs, progress and user closure',async () => {
  const {api,store,queue,clock} = await setup();
  await store.edit(s => {s.lastGlobalScanAt=0;});
  expect(await queue.enqueue(['1','2'],false)).toBe(0);
  const counts = await Promise.all([queue.enqueue(['1','2','3'],true),queue.enqueue(['1'],true)]);
  expect(counts).toEqual([2,0]);
  expect(api.tabs.create).toHaveBeenCalledExactlyOnceWith({url:'about:blank',active:false});
  expect(progress(await store.runtime(),(await store.local()).courses)).toMatchObject({index:1,total:2});
  await queue.onTabRemoved(12);
  expect((await store.runtime()).activeTask?.tabId).toBe(100);
  await queue.onTabRemoved(100); clock(3000); await queue.tick();
  expect(progress(await store.runtime(),(await store.local()).courses)).toMatchObject({index:2,total:2});
  expect((await store.local()).courses['1'].lastError).toBeUndefined();
  await queue.onLecturesFound(101,'2',[]);
  expect(api.tabs.remove.mock.calls).toEqual([[101]]);
});
test('incremental jobs, retry cutoff, no user-tab navigation',async () => {
  const {api,store,queue,clock} = await setup();
  clock(12*3600000);
  await store.markLectureSynced('1','synced',{...lecture(),dateISO:'2026-08-18',filename:'a.txt',syncedAt:0});
  await store.markLecturePendingRetry('1','recent',1);
  await store.markLecturePendingRetry('1','due',0);
  const rows = ['synced','recent','due','new'].map(lecture);
  expect((await queue.onLecturesFound(5,'1',rows)).map(r => r.lectureKey)).toEqual(['due','new']);
  expect(api.tabs.update).not.toHaveBeenCalled();
  await queue.enqueue(['1'],true);
  await queue.onLecturesFound(100,'1',rows);
  expect((await store.runtime()).jobs[100]).toMatchObject({kind:'export',lectureKey:'due'});
  await queue.onExportResult(100,'1','due','no_transcript_yet');
  expect((await store.local()).courses['1'].pendingRetries.due).toBe(12*3600000);
  expect((await store.runtime()).jobs[100]).toMatchObject({lectureKey:'new'});
  await queue.onExportResult(100,'1','new','dry_run');
  expect(api.tabs.remove).toHaveBeenCalledExactlyOnceWith(100);
});
test.each(['lecture','course','login'])('%s deadline or redirect continues next course',async mode => {
  const {api,store,queue,clock} = await setup();
  await queue.enqueue(['1','2'],true);
  if (mode === 'login') await queue.onNavigation(100,'https://example.com/login');
  else {
    if (mode === 'lecture') await queue.onLecturesFound(100,'1',[lecture()]);
    clock(mode === 'lecture' ? 45000 : 180000);
    await queue.tick();
  }
  expect((await store.local()).courses['1'].lastError?.code).toBe(mode === 'login' ? 'login_required' : 'timeout');
  expect(api.tabs.remove).toHaveBeenCalledExactlyOnceWith(100);
  clock(3000); await queue.tick();
  expect((await store.runtime()).activeTask?.courseId).toBe('2');
});
test('foreground list exports from a separate managed tab without advancing global cooldown',async () => {
  const {api,store,queue} = await setup();
  await store.edit(s => { s.lastGlobalScanAt = 0; });
  await queue.onLecturesFound(15,'1',[lecture()],true);
  expect(api.tabs.update.mock.calls).toEqual([[100,{url:lecture().url}]]);
  await queue.onExportResult(100,'1','one','dry_run');
  expect(api.tabs.remove.mock.calls).toEqual([[100]]);
  expect((await store.local()).lastGlobalScanAt).toBe(0);
});
