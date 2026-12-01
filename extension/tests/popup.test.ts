import {describe, test, expect, vi} from 'vitest';
import {JSDOM} from 'jsdom';
import type {CourseRecord, PopupState} from '../src/shared/types';
import {defaults} from '../src/shared/storage';
import {
  courseNote, courseSubline, ERROR_TEXT, primaryButton, relativeTime, renderPopup, startPopup, statusLine, truncate,
  DRY_RUN_BANNER, HINT_ALL_DISABLED, HINT_NO_CANVAS, type Handlers,
} from '../src/ui/popup';

const NOW = new Date(2026, 8, 1, 12, 0).getTime();
const H = 3600000;
function course(over: Partial<CourseRecord> = {}): CourseRecord {
  return {courseId: '1', courseCode: 'MGMT7250', courseName: 'Strategic Management Seminar 2026 S2', ltiUrl: '',
    enabled: true, syncedLectures: {}, stagedLectures: {}, pendingRetries: {}, ...over};
}
function state(over: Partial<PopupState> = {}, storage: Partial<PopupState['storage']> = {}): PopupState {
  return {ok: true, syncing: false, canvasTabOpen: true, ...over,
    storage: {schemaVersion: 2, settings: {...defaults}, courses: {}, ...storage}};
}
function handlers(): Handlers { return {updateSettings: vi.fn(), toggleCourse: vi.fn(), manualSync: vi.fn()}; }
function root() { return new JSDOM('<div id="app"></div>').window.document.getElementById('app')!; }

describe('F5 relative time', () => {
  test.each([
    [NOW - 10_000, '刚刚'], [NOW - 5 * 60000, '5 分钟前'], [NOW - 3 * H, '3 小时前'],
    [new Date(2026, 7, 31, 9).getTime(), '昨天'], [new Date(2026, 7, 18, 9).getTime(), '8 月 18 日'],
  ])('%s → %s', (at, text) => expect(relativeTime(at, NOW)).toBe(text));
  test('future clamps to now', () => expect(relativeTime(NOW + 5000, NOW)).toBe('刚刚'));
});

describe('F1 status bar priority', () => {
  test('no courses', () => expect(statusLine(state(), NOW).text).toBe('还没找到课程。请先登录并打开一次 Canvas 页面。'));
  test('syncing beats errors', () => {
    const s = statusLine(state({syncing: true, progress: {index: 2, total: 3, courseCode: 'IS5540'}},
      {courses: {'1': course({lastError: {code: 'timeout', at: NOW}})}}), NOW);
    expect(s).toEqual({tone: 'blue', spinner: true, text: '正在检查 IS5540（第 2/3 门）…关闭此窗口不会中断同步'});
  });
  test('all disabled', () => expect(statusLine(state({}, {courses: {'1': course({enabled: false})}}), NOW).text)
    .toBe('已暂停所有课程。打开下方任意课程开关即可恢复同步。'));
  test('one error / many errors', () => {
    const one = statusLine(state({}, {courses: {'1': course({lastError: {code: 'login_required', at: NOW}})}}), NOW);
    expect(one).toEqual({tone: 'yellow', text: 'MGMT7250 上次没检查成功：' + ERROR_TEXT.login_required});
    const many = statusLine(state({}, {courses: {
      '1': course({lastError: {code: 'timeout', at: NOW}}), '2': course({courseId: '2', lastError: {code: 'unknown', at: NOW}})}}), NOW);
    expect(many.text).toBe('有 2 门课上次没检查成功，原因见下方课程列表。');
  });
  test('auto sync off', () => {
    const settings = {...defaults, autoSyncEnabled: false};
    expect(statusLine(state({}, {settings, courses: {'1': course()}}), NOW).text)
      .toBe('自动同步已关闭（上次检查：尚未检查）。需要更新时请点「立即同步」。');
    expect(statusLine(state({}, {settings, lastGlobalScanAt: NOW - 2 * H, courses: {'1': course()}}), NOW).text)
      .toBe('自动同步已关闭（上次检查：2 小时前）。需要更新时请点「立即同步」。');
  });
  test('never checked, cooldown, cooldown passed', () => {
    expect(statusLine(state({}, {courses: {'1': course()}}), NOW).text).toBe('已找到 1 门课，尚未检查。打开 Canvas 或点「立即同步」即可开始。');
    const last = NOW - 2 * H;
    expect(statusLine(state({nextAutoScanAt: last + 6 * H}, {lastGlobalScanAt: last, courses: {'1': course()}}), NOW).text)
      .toBe('上次检查：2 小时前 · 约 4 小时后打开 Canvas 时自动再查');
    expect(statusLine(state({nextAutoScanAt: NOW + 60000}, {lastGlobalScanAt: last, courses: {'1': course()}}), NOW).text)
      .toBe('上次检查：2 小时前 · 约 1 小时后打开 Canvas 时自动再查');
    expect(statusLine(state({nextAutoScanAt: NOW - 1}, {lastGlobalScanAt: NOW - 7 * H, courses: {'1': course()}}), NOW).text)
      .toBe('上次检查：7 小时前 · 下次打开 Canvas 时自动检查');
  });
  test('dry-run banner coexists with status', () => {
    const r = root();
    renderPopup(r, state({}, {settings: {...defaults, dryRun: true}, courses: {'1': course()}}), NOW,
      {expanded: new Set(), settingsOpen: false}, handlers());
    expect(r.querySelector('.dry-run')!.textContent).toBe(DRY_RUN_BANNER);
    expect(r.querySelector('.status')).not.toBeNull();
  });
});

describe('F2 course rows', () => {
  test('completed staging downloads are labelled as downloaded until the destination is verified', () => {
    const r = root();
    const record = {dateISO:'2026-08-18', title:'S', filename:'f.txt', syncedAt:1};
    renderPopup(r, state({}, {courses:{'1':course({stagedLectures:{a:record},syncedLectures:{b:record}})}}),
      NOW, {expanded:new Set(), settingsOpen:false}, handlers());
    expect(r.querySelector('.count')!.textContent).toBe('已下载 2 节');
    expect(r.querySelector('.course')!.textContent).toContain('其中 1 节请到存放文件夹核对归档结果');
  });
  test('third line: error beats retry, retry count, none', () => {
    expect(courseNote(course({pendingRetries: {a: 1, b: 2}, lastError: {code: 'timeout', at: 1}}))!.text)
      .toBe('⚠️ 上次失败：' + ERROR_TEXT.timeout);
    expect(courseNote(course({pendingRetries: {a: 1, b: 2}}))!.text).toBe('⏳ 2 节新课字幕还在生成中，稍后自动重试');
    expect(courseNote(course())).toBeNull();
  });
  test('second line truncates name at 18 chars and shows last check', () => {
    expect(truncate('一二三四五六七八九十一二三四五六七八九')).toBe('一二三四五六七八九十一二三四五六七八…');
    expect(courseSubline(course(), NOW)).toBe('Strategic Manageme… · 尚未检查');
    expect(courseSubline(course({lastCheckedAt: NOW - 3 * H}), NOW)).toBe('Strategic Manageme… · 3 小时前检查');
  });
  test('rendered row, toggle and click-to-expand error', () => {
    const r = root(), h = handlers();
    renderPopup(r, state({}, {courses: {'1': course({syncedLectures: {
      x: {dateISO: '2026-08-18', title: 'S', filename: 'f.txt', syncedAt: 1}}, lastError: {code: 'login_required', at: 1}})}}),
    NOW, {expanded: new Set(), settingsOpen: false}, h);
    expect(r.querySelector('.code')!.textContent).toBe('MGMT7250');
    expect(r.querySelector('.count')!.textContent).toBe('已归档 1 节');
    const err = r.querySelector<HTMLButtonElement>('.line3.error')!;
    expect(err.classList.contains('collapsed')).toBe(true);
    err.click();
    expect(err.classList.contains('collapsed')).toBe(false);
    const sw = r.querySelector<HTMLInputElement>('.course input[type=checkbox]')!;
    sw.checked = false; sw.dispatchEvent(new r.ownerDocument.defaultView!.Event('change'));
    expect(h.toggleCourse).toHaveBeenCalledWith('1', false);
  });
  test('no list without courses', () => {
    const r = root();
    renderPopup(r, state(), NOW, {expanded: new Set(), settingsOpen: false}, handlers());
    expect(r.querySelector('.courses')).toBeNull();
  });
});

describe('F3 main button', () => {
  test.each([
    ['idle', state({}, {courses: {'1': course()}}), '立即同步', false, undefined],
    ['dry run', state({}, {settings: {...defaults, dryRun: true}, courses: {'1': course()}}), '开始试运行（只检查不下载）', false, undefined],
    ['syncing', state({syncing: true}, {courses: {'1': course()}}), '同步中…（关闭弹窗不影响）', true, undefined],
    ['no courses, canvas open', state({canvasTabOpen: true}), '立即同步', false, undefined],
    ['no courses, no canvas', state({canvasTabOpen: false}), '立即同步', false, HINT_NO_CANVAS],
    ['all disabled', state({}, {courses: {'1': course({enabled: false})}}), '立即同步', false, HINT_ALL_DISABLED],
  ])('%s', (_name, s, label, disabled, hint) => {
    expect(primaryButton(s)).toEqual({label, disabled, hint});
  });
});

describe('F4 settings and messages', () => {
  test('controls call UPDATE_SETTINGS with valid patches', () => {
    const r = root(), h = handlers(), win = r.ownerDocument.defaultView!;
    renderPopup(r, state({}, {courses: {'1': course()}}), NOW, {expanded: new Set(), settingsOpen: true}, h);
    const vtt = r.querySelector<HTMLInputElement>('input[name=format][value=vtt]')!;
    vtt.checked = true; vtt.dispatchEvent(new win.Event('change'));
    const direct = r.querySelector<HTMLInputElement>('input[name=mode][value=direct]')!;
    direct.checked = true; direct.dispatchEvent(new win.Event('change'));
    const select = r.querySelector<HTMLSelectElement>('select')!;
    expect([...select.options].map(o => o.textContent)).toEqual(['1 小时', '3 小时', '6 小时', '12 小时', '24 小时']);
    expect(select.value).toBe('360');
    select.value = '720'; select.dispatchEvent(new win.Event('change'));
    const auto = r.querySelector<HTMLInputElement>('.top input')!;
    auto.checked = false; auto.dispatchEvent(new win.Event('change'));
    expect(vi.mocked(h.updateSettings).mock.calls.map(c => c[0])).toEqual([
      {preferredFormat: 'vtt'}, {mode: 'direct'}, {cooldownMinutes: 720}, {autoSyncEnabled: false}]);
  });
  test('startPopup renders state, sends manual sync and shows reason hint', async () => {
    const r = root();
    let listener: ((m: any) => void) | undefined;
    const sendMessage = vi.fn(async (m: any) => m.type === 'GET_POPUP_STATE'
      ? state({}, {courses: {'1': course({enabled: false})}})
      : {ok: true, started: false, reason: 'all_disabled'});
    await startPopup({runtime: {sendMessage, onMessage: {addListener: (fn: any) => { listener = fn; }}}} as any, r, () => NOW);
    expect(r.querySelector('h1')!.textContent).toBe('Echo 字幕归档');
    r.querySelector<HTMLButtonElement>('.primary')!.click();
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith({type: 'TRIGGER_MANUAL_SYNC'}));
    await vi.waitFor(() => expect(r.querySelector('.hint')!.textContent).toBe(HINT_ALL_DISABLED));
    const before = sendMessage.mock.calls.length;
    listener!({type: 'STATE_CHANGED'});
    await vi.waitFor(() => expect(sendMessage.mock.calls.length).toBe(before + 1));
  });
});
