export const BLOCKED_KEYWORDS = /\b(clear|delete|remove|trash|recycle|log\s*out|sign\s*out|submit|drop|edit)\b|清空|清除|删除|移除|退出|提交/i;
const attrs = ['aria-label','title','data-testid','id','value','alt'];
export function extractElementSignature(el: Element): string {
  const nodes = [el, ...el.querySelectorAll('*')];
  const referencedLabels = nodes.flatMap(node => (node.getAttribute('aria-labelledby') || '').split(/\s+/)
    .filter(Boolean).map(id => node.ownerDocument.getElementById(id)?.textContent));
  const parts = [el.textContent, ...referencedLabels, ...nodes.flatMap(n => attrs.map(a => n.getAttribute(a)))];
  return parts.filter(Boolean).join(' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').trim();
}
export function isElementDisabled(el: Element): boolean {
  return !!el.closest(':disabled,[disabled],[aria-disabled="true"],[inert]');
}
export function evaluateClickSafety(el: HTMLElement, allow: RegExp) {
  const sig = extractElementSignature(el);
  const control = el.parentElement?.closest('button,a,[role="button"],[role="menuitem"],[role="option"]');
  const submit = el.closest('button,input') as HTMLButtonElement | HTMLInputElement | null;
  const submitsForm = !!submit?.form && (submit.type === 'submit' || submit.type === 'image');
  const blocked = submitsForm || BLOCKED_KEYWORDS.test(sig) || (!!control && BLOCKED_KEYWORDS.test(extractElementSignature(control)));
  const reason = blocked ? 'blocked' : isElementDisabled(el) ? 'disabled' : !allow.test(sig) ? 'not_allowed' : 'ok';
  return {allowed: reason === 'ok', reason} as const;
}
export function safeClick(el: HTMLElement, allow: RegExp): boolean {
  if (!evaluateClickSafety(el, allow).allowed) return false;
  el.click();
  return true;
}
