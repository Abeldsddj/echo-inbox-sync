import type { Area } from './browser';
import type { CourseRecord, DiscoveredCourse, InboxSyncSettings, InboxSyncStorage, LastErrorCode, RuntimeSessionState, SaveMode, SyncedLectureRecord } from './types';

export const defaults: InboxSyncSettings = {autoSyncEnabled:true, cooldownMinutes:360, preferredFormat:'txt', mode:'staging', dryRun:false};
const localKey = 'echoInboxSyncState', runtimeKey = 'echoInboxRuntime';

export class Serial {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work);
    this.tail = next.catch(() => {});
    return next;
  }
}
export class Store {
  cachedRuntime?: RuntimeSessionState;
  private writes = new Serial();
  constructor(private areas: {local: Area; session: Area}) {}
  async local(): Promise<InboxSyncStorage> {
    const data = (await this.areas.local.get(localKey))[localKey] as Partial<InboxSyncStorage> | undefined;
    const courses: Record<string, CourseRecord> = Object.create(null);
    for (const [id, course] of Object.entries(data?.courses ?? {})) {
      const current = Object.assign({enabled:true, syncedLectures:{}, stagedLectures:{}, pendingRetries:{}}, course);
      if (data?.schemaVersion !== 2) {
        // Version 1 kept only a basename. Its download destination cannot be recovered.
        current.stagedLectures = {...current.syncedLectures, ...current.stagedLectures};
        current.syncedLectures = {};
      }
      courses[id] = current;
    }
    return {...data, schemaVersion:2, settings:{...defaults, ...data?.settings}, courses};
  }
  async runtime(): Promise<RuntimeSessionState> {
    const value = (await this.areas.session.get(runtimeKey))[runtimeKey] as Partial<RuntimeSessionState>;
    return {queue:[], managedTabIds:[], jobs:{}, activeDownloads:{}, total:0, remaining:[], results:{}, ...value};
  }
  edit(fn: (state: InboxSyncStorage) => void) {
    return this.writes.run(async () => {
      const state = await this.local();
      fn(state);
      await this.areas.local.set({[localKey]:state});
      return state;
    });
  }
  editRuntime(fn: (state: RuntimeSessionState) => void) {
    return this.writes.run(async () => {
      const state = await this.runtime();
      fn(state);
      await this.areas.session.set({[runtimeKey]:state});
      this.cachedRuntime = state;
      return state;
    });
  }
  upsertDiscoveredCourses(rows: DiscoveredCourse[]) {
    return this.edit(s => { for (const row of rows) {
      const prior = s.courses[row.courseId];
      s.courses[row.courseId] = {...{enabled:true, syncedLectures:{}, stagedLectures:{}, pendingRetries:{}}, ...prior, ...row};
    } });
  }
  markLectureSynced(id: string, key: string, record: SyncedLectureRecord, mode: SaveMode = 'direct') {
    return this.edit(s => {
      const course = s.courses[id];
      if (mode === 'direct') {
        course.syncedLectures[key] = record;
        delete course.stagedLectures[key];
      } else if (!Object.hasOwn(course.syncedLectures, key)) {
        course.stagedLectures[key] = record;
      }
      delete course.pendingRetries[key];
    });
  }
  markLecturePendingRetry(id: string, key: string, now: number) {
    return this.edit(s => { s.courses[id].pendingRetries[key] = now; });
  }
  setCourseEnabled(id: string, enabled: boolean) {
    return this.edit(s => { s.courses[id].enabled = enabled; });
  }
  setCourseError(id: string, code?: LastErrorCode, at = Date.now()) {
    return this.edit(s => {
      if (code) s.courses[id].lastError = {code, at};
      else delete s.courses[id].lastError;
    });
  }
}
