import {test,expect} from 'vitest';
import {Store} from '../src/shared/storage';
import {fakeBrowser,course} from './fake';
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
