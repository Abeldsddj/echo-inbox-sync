import {afterEach,test,expect,vi} from 'vitest';
import {bindWorker} from '../src/background/service_worker';
import {fakeBrowser,course,lecture,popupSender,echoSender} from './fake';
import type {Message} from '../src/shared/types';
import {Store} from '../src/shared/storage';
import {Downloads} from '../src/background/downloads';
import type {Browser} from '../src/shared/browser';

afterEach(() => vi.useRealTimers());
async function setup() {
  vi.useFakeTimers();
  const api = fakeBrowser();
  const sw = bindWorker(api,() => 1000);
  await sw.queue.tick();
  const popup = (msg:Message) => sw.dispatch(msg,popupSender);
  return {api,sw,popup};
}
test('manual sync reasons, popup progress, settings and badges',async () => {
  const {sw,api,popup} = await setup();
  const manual = () => popup({type:'TRIGGER_MANUAL_SYNC'});
  expect(await manual()).toMatchObject({started:false,reason:'no_courses_no_canvas'});
  api.tabs.query.mockResolvedValue([{id:22}]);
  expect(await manual()).toMatchObject({started:true,reason:'discovering'});
  expect(api.tabs.sendMessage).toHaveBeenCalledWith(22,{type:'TRIGGER_CANVAS_DISCOVERY',force:true});
  await sw.store.upsertDiscoveredCourses([course()]);
  await sw.store.markLectureSynced('1','old',{dateISO:'2026-08-18',title:'old',filename:'prior.txt',syncedAt:0});
  expect(await popup({type:'TOGGLE_COURSE',courseId:'missing',enabled:false})).toMatchObject({error:'unknown_course'});
  await popup({type:'TOGGLE_COURSE',courseId:'1',enabled:false});
  expect(await manual()).toMatchObject({started:false,reason:'all_disabled'});
  await popup({type:'TOGGLE_COURSE',courseId:'1',enabled:true});
  expect((await sw.store.local()).courses['1'].syncedLectures.old.filename).toBe('prior.txt');
  for (const patch of [{cooldownMinutes:42},{dryRun:'false'},{mode:'upload'},{unknown:true}]) {
    expect(await popup({type:'UPDATE_SETTINGS',patch} as Message)).toMatchObject({ok:false,error:'invalid_settings'});
  }
  expect(await popup({type:'UPDATE_SETTINGS',patch:{cooldownMinutes:60}})).toMatchObject({ok:true,settings:{cooldownMinutes:60}});
  expect(await manual()).toMatchObject({started:true});
  expect(await manual()).toMatchObject({started:false,reason:'already_running'});
  expect(await popup({type:'GET_POPUP_STATE'})).toMatchObject({syncing:true,progress:{index:1,total:1,courseCode:'MGMT7250'},
    canvasTabOpen:true,nextAutoScanAt:3601000});
  await sw.changed(); expect(api.action.setBadgeText).toHaveBeenLastCalledWith({text:'…'});
  await sw.queue.onNavigation(100,'https://example.com/signin');
  await sw.changed(); expect(api.action.setBadgeText).toHaveBeenLastCalledWith({text:'!'});
  expect(api.action.setBadgeBackgroundColor).toHaveBeenCalled();
  await sw.store.setCourseError('1'); await sw.changed();
  expect(api.action.setBadgeText).toHaveBeenLastCalledWith({text:''});
});
function suggested(handler: Downloads,item: {id:number;url:string;filename:string}) {
  return new Promise<unknown[]>(resolve => handler.determine(item,(...args) => resolve(args)));
}
test.each(['complete','interrupted'])('cold worker recovers download and handles %s',async status => {
  const {sw,api} = await setup();
  const discovered = await sw.dispatch({type:'COURSES_DISCOVERED',courses:[course()]},{url:course().ltiUrl,frameId:0});
  expect(discovered).toMatchObject({enqueued:1});
  expect(await sw.dispatch({type:'WHO_AM_I',pageUrl:echoSender.url},echoSender)).toMatchObject({managed:true,job:{kind:'scan_list'}});
  await sw.dispatch({type:'LECTURES_FOUND',courseId:'1',lectures:[lecture()]},echoSender);
  const msg = {type:'REGISTER_PENDING_DOWNLOAD',courseId:'1',lectureKey:'one',title:'Seminar',dateISO:'2026-08-18',ext:'txt'} as const;
  const reg = await sw.dispatch(msg,echoSender);
  expect(reg.ok).toBe(true);
  expect(await sw.dispatch(msg,echoSender)).toMatchObject({ok:false,error:'busy'});
  const cold = new Downloads(new Store(api.storage),() => 1001,() => {});
  for (const filename of ['report.pdf','syllabus.txt']) {
    expect(await suggested(cold,{id:6,url:'https://example.com/file',filename})).toEqual([]);
  }
  const item = {id:7,url:'https://echo360.org/file',filename:'caption.txt'};
  expect(await suggested(cold,item)).toEqual([{filename:'_echo_inbox_staging/MGMT7250/2026-08-18_MGMT7250_Seminar.txt',conflictAction:'uniquify'}]);
  expect(await suggested(cold,{...item,id:8})).toEqual([]);
  expect((await sw.store.local()).courses['1'].syncedLectures.one).toBeUndefined();
  await cold.onChanged({id:7,state:{current:status}});
  const state = (await sw.store.local()).courses['1'];
  expect(state.syncedLectures.one).toBeUndefined();
  if (status === 'complete') expect(state.stagedLectures.one.filename).toBe('2026-08-18_MGMT7250_Seminar.txt');
  else { expect(state.stagedLectures.one).toBeUndefined(); expect(state.lastError?.code).toBe('download_interrupted'); }
  expect(await sw.dispatch({type:'WAIT_DOWNLOAD_RESULT',token:reg.token,timeoutMs:0},echoSender)).toMatchObject({ok:true,status});
});
test('cold storage failure or stalled read releases download exactly once',async () => {
  const {api} = await setup();
  const cold = new Downloads(new Store(api.storage),Date.now,() => {});
  const item = {id:1,url:'https://echo360.org/demo',filename:'demo.txt'};
  api.storage.session.get.mockRejectedValueOnce(Error('unavailable'));
  expect(await suggested(cold,item)).toEqual([]);
  let release: Function;
  api.storage.session.get.mockImplementationOnce(() => new Promise(resolve => {release=resolve;}));
  const reply = vi.fn();
  expect(cold.determine(item,reply)).toBe(true);
  await vi.advanceTimersByTimeAsync(1999);
  expect(reply.mock.calls).toEqual([[]]);
  release!({}); await vi.advanceTimersByTimeAsync(1);
  expect(reply).toHaveBeenCalledTimes(1);
});

test('Canvas discovery through both official player downloads survives fresh page documents',async () => {
  const {discoverAndReportCourses} = await import('../src/content/canvas_bridge');
  const {runEchoWorker} = await import('../src/content/echo_worker');
  const {fixture} = await import('./dom_fixture');
  const api = fakeBrowser(), worker = bindWorker(api);
  const canvas = fixture('canvas','https://canvas.anu.edu.au/courses/1');
  const request = (m:Message, sender:typeof popupSender | typeof echoSender) =>
    new Promise<any>(resolve => { api.runtime.onMessage.emit(m,sender,resolve); });
  const canvasApi = {...api,runtime:{...api.runtime,sendMessage:(m:Message) => request(m,{url:canvas.URL})}};
  const fetcher = vi.fn(async (url:string) => new Response(JSON.stringify(
    url.includes('/tabs') ? [{id:'external_tool_7',label:'Recordings',html_url:'/courses/1/external_tools/7'}] :
      [{id:1,name:'Synthetic course',course_code:'MGMT7250'}])));
  await discoverAndReportCourses(canvasApi,fetcher,canvas,false);
  expect(api.tabs.update).toHaveBeenLastCalledWith(100,{url:'https://canvas.anu.edu.au/courses/1/external_tools/7'});
  const send = (msg:Message) => request(msg,echoSender);
  await runEchoWorker(fixture('list'),send,0);
  const names:string[] = [];
  const clickErrors:unknown[] = [];
  for (const downloadId of [1,2]) {
    const job = (await worker.store.runtime()).jobs[100];
    expect(job.kind).toBe('export');
    const player = fixture('player',job.url);
    player.querySelector('[aria-label="Transcripts"]')!.addEventListener('click',() => player.querySelector('section')!.hidden=false);
    player.querySelector('#download')!.addEventListener('click',() => {
      api.downloads.onDeterminingFilename.emit({id:downloadId,url:'https://echo360.org/download',filename:'example-transcript.txt'},
        (suggestion?:{filename:string}) => {
          if (!suggestion) { clickErrors.push('missing path'); return; }
          names.push(suggestion.filename);
          api.downloads.onChanged.emit({id:downloadId,state:{current:'complete'}});
        });
    });
    await runEchoWorker(player,send,0);
  }
  expect(clickErrors).toEqual([]);
  expect(names).toEqual(['_echo_inbox_staging/MGMT7250/2026-08-18_MGMT7250_Seminar.txt',
    '_echo_inbox_staging/MGMT7250/2026-08-19_MGMT7250_Discussion.txt']);
  const downloaded = (await worker.store.local()).courses['1'];
  expect(Object.keys(downloaded.stagedLectures)).toHaveLength(2);
  expect(downloaded.syncedLectures).toEqual({});
  expect(downloaded.lastError).toBeUndefined();
  expect(api.tabs.remove.mock.calls).toEqual([[100]]);
  expect((await worker.store.runtime()).managedTabIds).toEqual([]);
});

test('staged completion survives restart and a mode change, manual direct sync recovers it exactly once', async () => {
  const {api, sw, popup} = await setup();
  await sw.store.upsertDiscoveredCourses([course()]);
  const start = () => popup({type:'TRIGGER_MANUAL_SYNC'});
  async function discover() {
    const id = (await sw.store.runtime()).activeTask!.tabId;
    const sender = {...echoSender, tab:{id}};
    const found = await sw.dispatch({type:'LECTURES_FOUND',courseId:'1',lectures:[lecture()]},sender);
    return {id, sender, found};
  }
  async function download(downloadId:number, changeTo:'direct'|'staging', expectedRoot:string) {
    const {sender,found} = await discover();
    expect(found.toExport).toEqual([lecture()]);
    expect(await sw.dispatch({type:'REGISTER_PENDING_DOWNLOAD',courseId:'1',lectureKey:'one',
      dateISO:'2026-08-18',title:'Seminar',ext:'txt'},sender)).toMatchObject({ok:true});
    const cold = new Downloads(new Store(api.storage),() => 1001,() => {});
    expect(await suggested(cold,{id:downloadId,url:'https://echo360.org/file',filename:'example-transcript.txt'}))
      .toEqual([{filename:expectedRoot+'/MGMT7250/2026-08-18_MGMT7250_Seminar.txt',conflictAction:'uniquify'}]);
    await popup({type:'UPDATE_SETTINGS',patch:{mode:changeTo}});
    await new Downloads(new Store(api.storage),() => 1002,() => {}).onChanged({id:downloadId,state:{current:'complete'}});
    await sw.dispatch({type:'EXPORT_RESULT',courseId:'1',lectureKey:'one',status:'downloaded'},sender);
  }
  await start();
  await download(7,'direct','_echo_inbox_staging');
  const state = (await popup({type:'GET_POPUP_STATE'})).storage.courses['1'];
  expect(state.syncedLectures).toEqual({});
  expect(Object.keys(state.stagedLectures)).toEqual(['one']);
  await popup({type:'UPDATE_SETTINGS',patch:{mode:'staging'}});
  await start();
  expect((await discover()).found.toExport).toEqual([]);
  await popup({type:'UPDATE_SETTINGS',patch:{mode:'direct'}});
  await start();
  await download(8,'staging','inbox');
  const recovered = (await sw.store.local()).courses['1'];
  expect(recovered.syncedLectures.one.filename).toBe('2026-08-18_MGMT7250_Seminar.txt');
  expect(recovered.stagedLectures).toEqual({});
  await popup({type:'UPDATE_SETTINGS',patch:{mode:'direct'}});
  await start();
  expect((await discover()).found.toExport).toEqual([]);
});
