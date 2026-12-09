// The default items that the settings files (usr/*.xml) lack: asking about them, adding them.
// Spec: docs/spec/config.md「既定の設定に増えた項目」. Which commands exist is passed in
// (`isKnown`): the command table sits above this layer.

import { backend } from "../api/backend";
import type { IsKnown } from "../config/prune";
import { openDefaultsDialog } from "./dialogs";
import { logLine } from "./log";
import { setMessage } from "./message";
import { getState } from "./store";
import { loadUiConfig } from "./uiConfig";

/**
 * At startup (`startup`): asks about the default items not offered before, when there are any.
 * Option.CheckDefaults: shows every default item the files lack.
 */
export async function checkDefaults(startup: boolean) {
  const additions = await backend.defaultAdditions(startup);
  if (startup && additions.length === 0) return;
  // Not over a dialog opened in the meantime; Option.CheckDefaults shows them again.
  if (startup && getState().dialog) {
    logLine(`default items not asked about (a dialog was open): ${additions.length}`);
    return;
  }
  openDefaultsDialog(additions);
}

/** Adds the chosen default items (`Addition.id`) to the settings files, and reads them again. */
export async function addDefaults(chosen: string[], isKnown: IsKnown) {
  if (chosen.length === 0) return;
  const r = await backend.addDefaultItems(chosen);
  for (const f of r.failed) logLine(`add default items: ${f}`);
  if (r.added > 0) await loadUiConfig(isKnown);
  if (r.failed.length) setMessage(`設定ファイルに足せませんでした: ${r.failed[0]}`, 8000);
  else setMessage(`設定ファイルに ${r.added} 件足しました（元のファイルは usr の .bak）`, 5000);
}
