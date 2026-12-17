// Host plugin entry. On activation it makes sure the installed DeepSeek Harness Desktop
// 0.3.0-rc.3 app.asar has the localized tray "Restart DeepSeek Harness" entry.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { defaultAsarPath, ensurePatched, stateDir } from './lib/patcher.mjs';

export const name = 'dsh-desktop-tray-restart';

function writeStatus(result) {
  try {
    const dir = stateDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ checkedAt: new Date().toISOString(), ...result }, null, 2));
  } catch { /* status file is best-effort */ }
}

export function apply(ctx, config = {}) {
  let disposed = false;
  ctx.effect(() => {
    const timer = setTimeout(() => {
      if (disposed) return;
      try {
        const asarPath = typeof config.asar === 'string' && config.asar ? config.asar : defaultAsarPath();
        const result = ensurePatched(asarPath);
        writeStatus(result);
        if (result.changed) {
          console.info(`[dsh-desktop-tray-restart] patched ${asarPath}; fully exit and reopen DeepSeek Harness once more to load the new tray menu`);
        } else if (result.status === 'patched') {
          console.info('[dsh-desktop-tray-restart] tray patch is active in app.asar');
        } else if (result.status === 'unsupported' || result.status === 'error') {
          console.warn(`[dsh-desktop-tray-restart] skipped: ${result.reason}`);
        }
      } catch (error) {
        console.warn('[dsh-desktop-tray-restart] check failed:', error);
      }
    }, 1500);
    return () => { disposed = true; clearTimeout(timer); };
  }, 'dsh-desktop-tray-restart: ensure the tray patch');
}

export default { name, apply };
