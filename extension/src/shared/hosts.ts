const builtInCanvas = ['https://*.instructure.com/*', 'https://canvas.anu.edu.au/*'];
export function canvasPatterns(): string[] {
  const manifest = globalThis.chrome?.runtime.getManifest?.();
  return manifest?.content_scripts?.find(s => s.js.includes('canvas_bridge.js'))?.matches ?? builtInCanvas;
}
export function isEchoUrl(value?: string): boolean {
  try {
    const u = new URL(value || '');
    return u.protocol === 'https:' && /(^|\.)echo360\.(net\.au|org)$/.test(u.hostname);
  } catch { return false; }
}
export function isCanvasUrl(value?: string): boolean {
  try {
    const u = new URL(value || '');
    return u.protocol === 'https:' && canvasPatterns().some(pattern => {
      const match = /^https:\/\/(\*\.)?([a-z0-9.-]+)\//i.exec(pattern);
      return match && (u.hostname === match[2] || (match[1] && u.hostname.endsWith('.'+match[2])));
    });
  } catch { return false; }
}
