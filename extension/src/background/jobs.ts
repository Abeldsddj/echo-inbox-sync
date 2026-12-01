import type { Job, RuntimeSessionState } from '../shared/types';
export function jobForTab(state: RuntimeSessionState, tabId?: number): Job | null {
  return tabId === undefined ? null : state.jobs[String(tabId)] ?? null;
}
export function assignJob(state: RuntimeSessionState, tabId: number, job?: Job) {
  if (job) state.jobs[String(tabId)] = job;
  else delete state.jobs[String(tabId)];
}
