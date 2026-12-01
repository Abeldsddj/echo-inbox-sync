import {test,expect} from 'vitest';
import {Store} from '../src/shared/storage';
import {fakeBrowser,course,lecture} from './fake';
import {incremental} from '../src/background/scan_queue';
test('concurrent writes and rediscovery retain user state and ledger',async () => {
  const store = new Store(fakeBrowser().storage);
  await store.upsertDiscoveredCourses([course()]);
  const record = {title:'Synthetic',dateISO:'2026-08-18',filename:'demo.txt',syncedAt:5};
  await Promise.all([store.markLectureSynced('1','a',record),store.markLecturePendingRetry('1','b',42),
    store.setCourseEnabled('1',false),store.upsertDiscoveredCourses([{...course(),courseName:'Updated'}])]);
  expect((await store.local()).courses['1']).toMatchObject({enabled:false,courseName:'Updated',syncedLectures:{a:record},pendingRetries:{b:42}});
});
test('older settings and runtime receive defaults',async () => {
  const api = fakeBrowser();
  await api.storage.local.set({echoInboxSyncState:{settings:{dryRun:true}}});
  const store = new Store(api.storage);
  expect((await store.local()).settings).toMatchObject({dryRun:true,cooldownMinutes:360});
  expect((await store.runtime()).managedTabIds).toEqual([]);
});

test('version 1 entries with ambiguous destinations remain recoverable across restarts', async () => {
  const api = fakeBrowser(), store = new Store(api.storage);
  const old = {dateISO:'2026-08-18',title:'S',filename:'old.txt',syncedAt:5};
  await api.storage.local.set({echoInboxSyncState:{schemaVersion:1, settings:{mode:'direct'}, courses:{'1':{
    ...course(), enabled:false, syncedLectures:{one:old}, pendingRetries:{other:17}
  }}}});
  await store.upsertDiscoveredCourses([course()]);
  const migrated = (await new Store(api.storage).local()).courses['1'];
  expect(migrated).toMatchObject({enabled:false, syncedLectures:{}, stagedLectures:{one:old}, pendingRetries:{other:17}});
  expect(incremental(migrated,[lecture()],100,'direct')).toEqual([lecture()]);
  expect(incremental(migrated,[lecture()],100,'staging')).toEqual([]);
  await store.markLectureSynced('1','one',{...old,syncedAt:10},'direct');
  await store.markLectureSynced('1','one',old,'staging');
  const recovered = (await new Store(api.storage).local()).courses['1'];
  expect(recovered.stagedLectures).toEqual({});
  expect(recovered.syncedLectures.one.syncedAt).toBe(10);
  expect(incremental(recovered,[lecture()],100,'direct')).toEqual([]);
});
