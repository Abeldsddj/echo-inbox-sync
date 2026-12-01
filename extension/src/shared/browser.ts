import type { Message } from './types';
export interface Area {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}
interface Listener<F> { addListener(fn: F): void }
export interface Tab { id?: number; url?: string }
export interface Sender { tab?: Tab; url?: string; frameId?: number }
export interface DownloadItemLike { id?: number; url?: string; referrer?: string; finalUrl?: string; filename: string }
export type Suggest = (path?: {filename: string; conflictAction: 'uniquify'}) => void;
export interface Browser {
  storage: {local: Area; session: Area};
  runtime: {
    getManifest?: () => {content_scripts?: {js:string[]; matches:string[]}[]};
    sendMessage(message: Message): Promise<any>;
    onMessage: Listener<(message: Message, sender: Sender, reply: (result: unknown) => void) => boolean | void>;
  };
  tabs: {
    create(opts: {active: false; url: string}): Promise<Tab>;
    update(id: number, opts: {url: string}): Promise<Tab>;
    remove(id: number): Promise<void>;
    query(opts: {url: string[]}): Promise<Tab[]>;
    sendMessage(id: number, msg: Message): Promise<unknown>;
    onRemoved: Listener<(id: number) => void>;
    onUpdated: Listener<(id: number, change: {url?: string}, tab: Tab) => void>;
  };
  downloads: {
    onDeterminingFilename: Listener<(item: DownloadItemLike, suggest: Suggest) => boolean>;
    onChanged: Listener<(delta: {id: number; state?: {current?: string}}) => void>;
  };
  alarms: {create(name: string, opts: {when: number}): Promise<void>; onAlarm: Listener<(alarm: {name: string}) => void>};
  action: {setBadgeText(opts: {text: string}): Promise<void>; setBadgeBackgroundColor(opts: {color: string}): Promise<void>};
}
declare global { var chrome: Browser; }
