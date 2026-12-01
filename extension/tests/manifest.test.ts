// @vitest-environment jsdom
import {beforeAll, expect, test, vi} from 'vitest';
import {execFileSync} from 'node:child_process';
import {readFileSync,existsSync,mkdtempSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {defaults} from '../src/shared/storage';

beforeAll(() => {
  execFileSync(process.execPath,['scripts/build.mjs'],{stdio:'pipe'});
});
test('build produces manifest, standalone scripts and popup',() => {
  const m = JSON.parse(readFileSync('dist/manifest.json','utf8'));
  expect(m.permissions).toEqual(['storage','downloads','alarms']);
  expect(m.content_scripts.map((s:any) => s.all_frames)).toEqual([false,true]);
  expect(existsSync('dist/'+m.action.default_popup)).toBe(true);
  for (const script of [m.background.service_worker,...m.content_scripts.flatMap((s:any) => s.js)]) {
    expect(readFileSync('dist/'+script,'utf8')).not.toMatch(/\bimport\s*(?:\(|["'{*]|\w+\s+from)/);
  }
});

test('packaged popup loads its assets and renders the saved state', async () => {
  const manifest = JSON.parse(readFileSync('dist/manifest.json', 'utf8'));
  const page = pathToFileURL(resolve('dist', manifest.action.default_popup));
  document.documentElement.innerHTML = readFileSync(page, 'utf8');
  const stylesheet = document.querySelector('link[rel="stylesheet"]')!.getAttribute('href')!;
  const script = document.querySelector('script[type="module"]')!.getAttribute('src')!;
  expect(readFileSync(new URL(stylesheet, page), 'utf8').trim()).not.toBe('');

  const sendMessage = vi.fn(async () => ({
    ok: true, syncing: false, canvasTabOpen: false,
    storage: {schemaVersion: 2, courses: {}, settings: {...defaults, dryRun: true}},
  }));
  vi.stubGlobal('chrome', {runtime: {sendMessage, onMessage: {addListener: vi.fn()}}});
  try {
    await import(/* @vite-ignore */ new URL(script, page).href);
    await vi.waitFor(() => expect(document.querySelector('#app h1')?.textContent).toBe('Echo 字幕归档'));
    expect(sendMessage).toHaveBeenCalledWith({type: 'GET_POPUP_STATE'});
    const dryRun = document.querySelector<HTMLInputElement>('input[aria-label="试运行（只检查不下载）"]')!;
    expect(dryRun.checked).toBe(true);
    dryRun.click();
    expect(sendMessage).toHaveBeenCalledWith({type: 'UPDATE_SETTINGS', patch: {dryRun: false}});
  } finally {
    vi.unstubAllGlobals();
  }
});

test('student install package contains the README load folder, popup assets and both mover installers', () => {
  const unpacked = mkdtempSync(resolve(tmpdir(), 'echo-install-'));
  try {
    execFileSync(process.execPath, ['scripts/package-install.mjs', unpacked]);
    const readme = readFileSync(resolve(unpacked, 'README.md'), 'utf8');
    const loadFolder = readme.match(/加载已解压的扩展程序」.*?`([^`]+)`/)?.[1];
    expect(loadFolder).toBe('extension/dist');
    const root = resolve(unpacked, loadFolder!);
    const manifest = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8'));
    for (const script of [manifest.background.service_worker, ...manifest.content_scripts.flatMap((s:any) => s.js)]) {
      expect(readFileSync(resolve(root, script), 'utf8').length).toBeGreaterThan(0);
    }
    const popup = pathToFileURL(resolve(root, manifest.action.default_popup));
    const html = new DOMParser().parseFromString(readFileSync(popup, 'utf8'), 'text/html');
    for (const [selector, attr] of [['script[type=module]', 'src'], ['link[rel=stylesheet]', 'href']]) {
      const ref = html.querySelector(selector)!.getAttribute(attr)!;
      expect(readFileSync(new URL(ref, popup), 'utf8').length).toBeGreaterThan(0);
    }
    for (const file of ['choose_inbox_and_install.sh','choose_inbox_and_install.ps1','inbox_mover.py']) {
      expect(existsSync(resolve(unpacked, 'local-mover', file))).toBe(true);
    }
  } finally {
    rmSync(unpacked, {recursive:true, force:true});
  }
});
