// Popup 界面：只调用 spec.md §2 定好的消息（GET_POPUP_STATE / UPDATE_SETTINGS / TOGGLE_COURSE / TRIGGER_MANUAL_SYNC），
// 文案照 design.md §2 定稿原文。所有用户可见数据一律走 textContent，不拼 HTML。
import type { Browser } from '../shared/browser';
import type { CourseRecord, InboxSyncSettings, LastErrorCode, PopupState } from '../shared/types';

export const ERROR_TEXT: Record<LastErrorCode, string> = {
  login_required: '登录已过期，请重新登录 Canvas 后点「立即同步」',
  timeout: '网页加载太慢，已先跳过，下次会自动重试',
  echo_not_found: '没找到这门课的录像入口（如果这门课没有课堂录像，可以关掉它的开关）',
  download_interrupted: '下载被中断，请确认浏览器已关闭下载前的保存询问，再点「立即同步」',
  unknown: '检查时遇到意外，可稍后点「立即同步」重试；反复出现请重新打开 Canvas 再试',
};
export const DRY_RUN_BANNER = '当前为试运行模式，只检查不下载（可在下方「设置」中关闭）';
export const FOOTER_TEXT = '请在浏览器下载设置里关闭下载前的保存询问（Chrome 叫「下载前询问每个文件的保存位置」，Edge 叫「询问我每个文件的保存位置」），否则每节课都会弹保存窗口。';
export const HINT_NO_CANVAS = '请先在浏览器里打开并登录 Canvas，再回来点「立即同步」。';
export const HINT_ALL_DISABLED = '所有课程都已关闭，请先打开至少一门课的开关。';
export const COOLDOWN_OPTIONS = [60, 180, 360, 720, 1440];

const MINUTE = 60_000, HOUR = 3_600_000;

export function errorText(code: LastErrorCode | string): string {
  return ERROR_TEXT[code as LastErrorCode] ?? ERROR_TEXT.unknown;
}

/** 相对时间：「刚刚」「{n} 分钟前」「{n} 小时前」「昨天」「{M} 月 {D} 日」 */
export function relativeTime(at: number, now: number): string {
  const diff = Math.max(0, now - at);
  if (diff < MINUTE) return '刚刚';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} 分钟前`;
  if (diff < 24 * HOUR) return `${Math.floor(diff / HOUR)} 小时前`;
  const then = new Date(at), today = new Date(now);
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (then.getFullYear() === yesterday.getFullYear() && then.getMonth() === yesterday.getMonth() &&
      then.getDate() === yesterday.getDate()) return '昨天';
  return `${then.getMonth() + 1} 月 ${then.getDate()} 日`;
}

export function truncate(text: string, max = 18): string {
  const chars = [...text];
  return chars.length > max ? chars.slice(0, max).join('') + '…' : text;
}

export type Tone = 'gray' | 'blue' | 'yellow';
export interface StatusLine { text: string; tone: Tone; spinner?: boolean }

/** design.md §2.2 状态条：按优先级只返回一条 */
export function statusLine(state: PopupState, now: number): StatusLine {
  const {storage} = state;
  const courses = Object.values(storage.courses);
  if (!courses.length) return {text: '还没找到课程。请先登录并打开一次 Canvas 页面。', tone: 'gray'};
  if (state.syncing) {
    const p = state.progress;
    return {tone: 'blue', spinner: true, text: p
      ? `正在检查 ${p.courseCode}（第 ${p.index}/${p.total} 门）…关闭此窗口不会中断同步`
      : '正在检查课程…关闭此窗口不会中断同步'};
  }
  if (courses.every(c => !c.enabled)) return {text: '已暂停所有课程。打开下方任意课程开关即可恢复同步。', tone: 'gray'};
  const failed = courses.filter(c => c.lastError);
  if (failed.length === 1) {
    return {tone: 'yellow', text: `${failed[0].courseCode} 上次没检查成功：${errorText(failed[0].lastError!.code)}`};
  }
  if (failed.length > 1) return {tone: 'yellow', text: `有 ${failed.length} 门课上次没检查成功，原因见下方课程列表。`};
  const last = storage.lastGlobalScanAt;
  if (!storage.settings.autoSyncEnabled) {
    const when = last === undefined ? '尚未检查' : relativeTime(last, now);
    return {tone: 'gray', text: `自动同步已关闭（上次检查：${when}）。需要更新时请点「立即同步」。`};
  }
  if (last === undefined) {
    return {tone: 'gray', text: `已找到 ${courses.length} 门课，尚未检查。打开 Canvas 或点「立即同步」即可开始。`};
  }
  const next = state.nextAutoScanAt ?? last + storage.settings.cooldownMinutes * MINUTE;
  if (next > now) {
    const hours = Math.max(1, Math.ceil((next - now) / HOUR));
    return {tone: 'gray', text: `上次检查：${relativeTime(last, now)} · 约 ${hours} 小时后打开 Canvas 时自动再查`};
  }
  return {tone: 'gray', text: `上次检查：${relativeTime(last, now)} · 下次打开 Canvas 时自动检查`};
}

/** design.md §2.3 课程行第三行：出错优先于待重试；都没有返回 null */
export function courseNote(course: CourseRecord): {kind: 'error' | 'retry'; text: string} | null {
  if (course.lastError) return {kind: 'error', text: `⚠️ 上次失败：${errorText(course.lastError.code)}`};
  const retries = Object.keys(course.pendingRetries ?? {}).length;
  if (retries) return {kind: 'retry', text: `⏳ ${retries} 节新课字幕还在生成中，稍后自动重试`};
  return null;
}

export function courseSubline(course: CourseRecord, now: number): string {
  const checked = course.lastCheckedAt === undefined ? '尚未检查' : `${relativeTime(course.lastCheckedAt, now)}检查`;
  return course.courseName ? `${truncate(course.courseName)} · ${checked}` : checked;
}

/** design.md §2.4 主按钮六种情况 */
export function primaryButton(state: PopupState): {label: string; disabled: boolean; hint?: string} {
  const courses = Object.values(state.storage.courses);
  if (state.syncing) return {label: '同步中…（关闭弹窗不影响）', disabled: true};
  if (!courses.length) return {label: '立即同步', disabled: false, hint: state.canvasTabOpen ? undefined : HINT_NO_CANVAS};
  if (courses.every(c => !c.enabled)) return {label: '立即同步', disabled: false, hint: HINT_ALL_DISABLED};
  if (state.storage.settings.dryRun) return {label: '开始试运行（只检查不下载）', disabled: false};
  return {label: '立即同步', disabled: false};
}

export function manualSyncHint(reason?: string): string | undefined {
  if (reason === 'no_courses_no_canvas') return HINT_NO_CANVAS;
  if (reason === 'all_disabled') return HINT_ALL_DISABLED;
  return undefined;
}

export interface Handlers {
  updateSettings(patch: Partial<InboxSyncSettings>): void;
  toggleCourse(courseId: string, enabled: boolean): void;
  manualSync(): void;
}
export interface UiState { expanded: Set<string>; settingsOpen: boolean; hint?: string }

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, cls?: string, text?: string) {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function toggle(doc: Document, checked: boolean, label: string, onChange: (v: boolean) => void) {
  const wrap = el(doc, 'label', 'switch');
  const input = el(doc, 'input');
  input.type = 'checkbox';
  input.checked = checked;
  input.setAttribute('aria-label', label);
  input.addEventListener('change', () => onChange(input.checked));
  wrap.append(input, el(doc, 'span', 'slider'));
  return wrap;
}
function radioGroup(doc: Document, name: string, value: string, options: [string, string][], onChange: (v: string) => void) {
  const group = el(doc, 'div', 'radios');
  for (const [v, text] of options) {
    const label = el(doc, 'label', 'radio');
    const input = el(doc, 'input');
    input.type = 'radio';
    input.name = name;
    input.value = v;
    input.checked = v === value;
    input.addEventListener('change', () => { if (input.checked) onChange(v); });
    label.append(input, doc.createTextNode(text));
    group.append(label);
  }
  return group;
}
function settingRow(doc: Document, title: string, control: HTMLElement, note: string) {
  const row = el(doc, 'div', 'setting');
  row.append(el(doc, 'div', 'setting-title', title), control, el(doc, 'div', 'note', note));
  return row;
}

export function renderPopup(root: HTMLElement, state: PopupState, now: number, ui: UiState, h: Handlers): void {
  const doc = root.ownerDocument;
  const {settings} = state.storage;
  root.replaceChildren();

  const header = el(doc, 'header', 'top');
  const auto = el(doc, 'div', 'auto');
  auto.append(el(doc, 'span', undefined, '自动同步'),
    toggle(doc, settings.autoSyncEnabled, '自动同步', v => h.updateSettings({autoSyncEnabled: v})));
  header.append(el(doc, 'h1', undefined, 'Echo 字幕归档'), auto);
  root.append(header);

  if (settings.dryRun) root.append(el(doc, 'div', 'banner dry-run', DRY_RUN_BANNER));
  const status = statusLine(state, now);
  const bar = el(doc, 'div', `status tone-${status.tone}`);
  bar.setAttribute('role', 'status');
  if (status.spinner) bar.append(el(doc, 'span', 'spinner'));
  bar.append(el(doc, 'span', 'status-text', status.text));
  root.append(bar);

  const courses = Object.values(state.storage.courses)
    .sort((a, b) => a.courseCode.localeCompare(b.courseCode) || a.courseId.localeCompare(b.courseId));
  if (courses.length) {
    const list = el(doc, 'ul', 'courses');
    for (const course of courses) {
      const item = el(doc, 'li', 'course' + (course.enabled ? '' : ' off'));
      item.dataset.courseId = course.courseId;
      const sw = toggle(doc, course.enabled, `检查 ${course.courseCode}`, v => h.toggleCourse(course.courseId, v));
      const body = el(doc, 'div', 'course-body');
      const first = el(doc, 'div', 'line1');
      const directCount = Object.keys(course.syncedLectures).length;
      const unconfirmedCount = Object.keys(course.stagedLectures).length;
      first.append(el(doc, 'strong', 'code', course.courseCode),
        el(doc, 'span', 'count', unconfirmedCount ? `已下载 ${directCount + unconfirmedCount} 节` : `已归档 ${directCount} 节`));
      body.append(first, el(doc, 'div', 'line2', courseSubline(course, now)));
      if (unconfirmedCount) body.append(el(doc, 'div', 'line2', `其中 ${unconfirmedCount} 节请到存放文件夹核对归档结果。`));
      const note = courseNote(course);
      if (note) {
        const open = ui.expanded.has(course.courseId);
        const third = el(doc, note.kind === 'error' ? 'button' : 'div',
          `line3 ${note.kind}` + (note.kind === 'error' && !open ? ' collapsed' : ''), note.text);
        if (note.kind === 'error') {
          third.setAttribute('type', 'button');
          third.setAttribute('aria-expanded', String(open));
          third.addEventListener('click', () => {
            if (ui.expanded.has(course.courseId)) ui.expanded.delete(course.courseId); else ui.expanded.add(course.courseId);
            const now2 = ui.expanded.has(course.courseId);
            third.classList.toggle('collapsed', !now2);
            third.setAttribute('aria-expanded', String(now2));
          });
        }
        body.append(third);
      }
      item.append(sw, body);
      list.append(item);
    }
    root.append(list);
  }

  const btn = primaryButton(state);
  const action = el(doc, 'div', 'action');
  const button = el(doc, 'button', 'primary', btn.label);
  button.type = 'button';
  button.disabled = btn.disabled;
  button.addEventListener('click', () => h.manualSync());
  action.append(button);
  const hint = btn.disabled ? undefined : ui.hint ?? btn.hint;
  if (hint) action.append(el(doc, 'div', 'hint', hint));
  root.append(action);

  const details = el(doc, 'details', 'settings');
  details.open = ui.settingsOpen;
  details.addEventListener('toggle', () => { ui.settingsOpen = details.open; });
  details.append(el(doc, 'summary', undefined, '设置'));
  details.append(settingRow(doc, '字幕格式',
    radioGroup(doc, 'format', settings.preferredFormat, [['txt', '纯文字 .txt'], ['vtt', '带时间轴 .vtt']],
      v => h.updateSettings({preferredFormat: v as InboxSyncSettings['preferredFormat']})),
    '纯文字适合直接阅读或交给 AI 总结；带时间轴适合对照录像找具体片段'));
  details.append(settingRow(doc, '字幕存放位置',
    radioGroup(doc, 'mode', settings.mode, [['staging', '存到我指定的文件夹（需先运行安装文件）'], ['direct', '直接存到『下载/inbox』（不用安装）']],
      v => h.updateSettings({mode: v as InboxSyncSettings['mode']})),
    '选第一项时，新字幕会先暂存在『下载/_echo_inbox_staging』再自动搬走，请不要手动删这个文件夹；不想安装 Python 请选第二项。'));
  const select = el(doc, 'select');
  select.setAttribute('aria-label', '检查间隔');
  for (const minutes of COOLDOWN_OPTIONS) {
    const option = el(doc, 'option', undefined, `${minutes / 60} 小时`);
    option.value = String(minutes);
    option.selected = minutes === settings.cooldownMinutes;
    select.append(option);
  }
  select.addEventListener('change', () => h.updateSettings({cooldownMinutes: Number(select.value)}));
  details.append(settingRow(doc, '检查间隔', select, '打开 Canvas 时，距上次检查超过这个时间才会再查'));
  details.append(settingRow(doc, '试运行（只检查不下载）',
    toggle(doc, settings.dryRun, '试运行（只检查不下载）', v => h.updateSettings({dryRun: v})),
    '仅用于排查问题，打开后不会真正保存文件，平时请保持关闭'));
  root.append(details);

  root.append(el(doc, 'footer', 'footer', FOOTER_TEXT));
}

export function startPopup(api: Pick<Browser, 'runtime'>, root: HTMLElement, now: () => number = Date.now) {
  const ui: UiState = {expanded: new Set(), settingsOpen: false};
  let state: PopupState | undefined;
  const draw = () => { if (state) renderPopup(root, state, now(), ui, handlers); };
  async function refresh() {
    const next = await api.runtime.sendMessage({type: 'GET_POPUP_STATE'}).catch(() => undefined);
    if (next?.ok) { state = next as PopupState; draw(); }
  }
  const handlers: Handlers = {
    updateSettings(patch) {
      void api.runtime.sendMessage({type: 'UPDATE_SETTINGS', patch}).then(refresh, refresh);
    },
    toggleCourse(courseId, enabled) {
      void api.runtime.sendMessage({type: 'TOGGLE_COURSE', courseId, enabled}).then(refresh, refresh);
    },
    manualSync() {
      ui.hint = undefined;
      void api.runtime.sendMessage({type: 'TRIGGER_MANUAL_SYNC'}).then(res => {
        ui.hint = res?.ok ? manualSyncHint(res.reason) : undefined;
        return refresh();
      }, refresh);
    },
  };
  api.runtime.onMessage.addListener(msg => { if (msg.type === 'STATE_CHANGED') void refresh(); });
  return refresh();
}

if (typeof document !== 'undefined' && typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function') {
  const root = document.getElementById('app');
  if (root) void startPopup(chrome, root);
}
