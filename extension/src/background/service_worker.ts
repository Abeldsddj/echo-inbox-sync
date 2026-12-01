import type { Browser, Sender } from '../shared/browser';
import type { InboxSyncSettings, Message, PopupState } from '../shared/types';
import { canvasPatterns, isCanvasUrl, isEchoUrl } from '../shared/hosts';
import { Serial, Store } from '../shared/storage';
import { Downloads } from './downloads';
import { ScanQueue, progress } from './scan_queue';
import { jobForTab } from './jobs';

function validPatch(patch: Partial<InboxSyncSettings>) {
  const validators: Record<string,(x: unknown) => boolean> = {
    autoSyncEnabled:x => typeof x === 'boolean', dryRun:x => typeof x === 'boolean',
    preferredFormat:x => x === 'txt' || x === 'vtt', mode:x => x === 'direct' || x === 'staging',
    cooldownMinutes:x => [60,180,360,720,1440].includes(Number(x)) && typeof x === 'number'
  };
  return patch && typeof patch === 'object' && !Array.isArray(patch) &&
    Object.entries(patch).every(([k,v]) => Object.hasOwn(validators,k) && validators[k](v));
}
export function bindWorker(api: Browser, now = Date.now) {
  const store = new Store(api.storage), badge = new Serial();
  function changed() {
    return badge.run(async () => {
      const [local, rt] = await Promise.all([store.local(),store.runtime()]);
      const text = rt.activeTask || rt.queue.length ? '…' : Object.values(local.courses).some(c => c.lastError) ? '!' : '';
      if (text === '!') await api.action.setBadgeBackgroundColor({color:'#E8AA19'});
      await api.action.setBadgeText({text});
      await api.runtime.sendMessage({type:'STATE_CHANGED'}).catch(() => {});
    });
  }
  const queue = new ScanQueue({storage:store, tabs:api.tabs, now, setTimer:setTimeout,
    clearTimer:timer => clearTimeout(timer as number), wakeAt:when => { void api.alarms.create('course-deadline',{when}); }, changed});
  const downloads = new Downloads(store,now,changed);
  const canvasTabs = () => api.tabs.query({url:canvasPatterns()});
  async function dispatch(msg: Message, sender: Sender) {
    const id = sender.tab?.id;
    const echo = id !== undefined && isEchoUrl(sender.url);
    const popup = !sender.tab && sender.url?.startsWith('chrome-extension://');
    switch (msg.type) {
      case 'COURSES_DISCOVERED': {
        if (!isCanvasUrl(sender.url) || sender.frameId) break;
        const rows = msg.courses.filter(c => c.courseId && c.courseCode && (!c.ltiUrl ||
          (isCanvasUrl(c.ltiUrl) && new URL(c.ltiUrl).origin === new URL(sender.url!).origin)));
        await store.upsertDiscoveredCourses(rows);
        const enqueued = await queue.enqueue(rows.map(c => c.courseId),!!msg.force);
        await changed();
        return {ok:true,enqueued};
      }
      case 'WHO_AM_I': {
        if (!echo) break;
        const [rt,local] = await Promise.all([store.runtime(),store.local()]);
        return {ok:true, job:jobForTab(rt,id), managed:rt.managedTabIds.includes(id!), settings:local.settings};
      }
      case 'LECTURES_FOUND': {
        if (!echo) break;
        const rt = await store.runtime(), job = jobForTab(rt,id);
        const local = await store.local();
        const hinted = Object.values(local.courses).filter(c => c.courseCode === msg.courseCodeHint);
        const courseId = job?.courseId ?? (hinted.length === 1 ? hinted[0].courseId : undefined);
        if (!courseId || (!job && !local.settings.autoSyncEnabled)) return {ok:true,toExport:[]};
        const toExport = await queue.onLecturesFound(id!,courseId,msg.lectures,!job);
        return {ok:true,toExport};
      }
      case 'REGISTER_PENDING_DOWNLOAD':
        if (echo) return downloads.register(id!, msg);
        break;
      case 'WAIT_DOWNLOAD_RESULT':
        if (echo) return {ok:true,...await downloads.wait(msg.token,msg.timeoutMs)};
        break;
      case 'EXPORT_RESULT':
        if (!echo) break;
        await queue.onExportResult(id!,msg.courseId,msg.lectureKey,msg.status,msg.error);
        await changed();
        return {ok:true};
      case 'GET_POPUP_STATE': {
        if (!popup && !isCanvasUrl(sender.url)) break;
        const [storage,rt,tabs] = await Promise.all([store.local(),store.runtime(),canvasTabs()]);
        return {ok:true, storage, syncing:!!rt.activeTask || !!rt.queue.length, progress:progress(rt,storage.courses),
          canvasTabOpen:!!tabs.length, nextAutoScanAt:storage.lastGlobalScanAt === undefined ? undefined :
            storage.lastGlobalScanAt+storage.settings.cooldownMinutes*60000} satisfies PopupState;
      }
      case 'UPDATE_SETTINGS': {
        if (!popup) break;
        if (!validPatch(msg.patch)) return {ok:false,error:'invalid_settings'};
        const state = await store.edit(s => { Object.assign(s.settings,msg.patch); });
        await changed();
        return {ok:true,settings:state.settings};
      }
      case 'TOGGLE_COURSE':
        if (!popup || typeof msg.enabled !== 'boolean') break;
        if (!(await store.local()).courses[msg.courseId]) return {ok:false,error:'unknown_course'};
        await store.setCourseEnabled(msg.courseId,msg.enabled);
        await changed();
        return {ok:true};
      case 'TRIGGER_MANUAL_SYNC': {
        if (!popup) break;
        const [local,rt] = await Promise.all([store.local(),store.runtime()]);
        if (rt.activeTask || rt.queue.length) return {ok:true,started:false,reason:'already_running'};
        const ids = Object.keys(local.courses);
        if (!ids.length) {
          const tab = (await canvasTabs())[0];
          if (tab?.id === undefined) return {ok:true,started:false,reason:'no_courses_no_canvas'};
          await api.tabs.sendMessage(tab.id,{type:'TRIGGER_CANVAS_DISCOVERY',force:true});
          return {ok:true,started:true,reason:'discovering'};
        }
        const enabled = ids.filter(k => local.courses[k].enabled && (!msg.courseId || k === msg.courseId));
        if (!enabled.length) return {ok:true,started:false,reason:'all_disabled'};
        const count = await queue.enqueue(enabled,true);
        return count ? {ok:true,started:true} : {ok:true,started:false,reason:'already_running'};
      }
    }
    return {ok:false,error:'invalid_request'};
  }
  api.runtime.onMessage.addListener((msg,sender,reply) => {
    if (msg.type === 'STATE_CHANGED') return;
    void dispatch(msg,sender).then(reply,() => reply({ok:false,error:'unknown'}));
    return true;
  });
  downloads.bind(api);
  api.tabs.onRemoved.addListener(id => { void queue.onTabRemoved(id); });
  api.tabs.onUpdated.addListener((id,change) => { if (change.url) void queue.onNavigation(id,change.url); });
  api.alarms.onAlarm.addListener(a => { if (a.name === 'course-deadline') void queue.tick(); });
  void queue.tick();
  return {dispatch,store,queue,downloads,changed};
}
if (typeof chrome !== 'undefined' && chrome.downloads) bindWorker(chrome);
