// Recording the tab layout and going back to it: Tab.Undo / Tab.Redo.
// Spec: docs/spec/tabs.md「タブの表示を元に戻す」

import * as H from "../model/tabHistory";
import type { TabsState } from "../model/tabs";
import { getViewFor } from "./folderViews";
import { reloadPane } from "./loading";
import { setMessage } from "./message";
import { emptyPane, getState, setState } from "./store";
import { withoutPanes } from "./tabActions";

/** False until startup has put the tabs back: restoring them is not a change to undo. */
let recording = false;
/** True while a layout from the history is being put in: that is not a new change. */
let applying = false;
/** When the last change was recorded (changes close together are one step). */
let lastAt = -Infinity;

/** Startup is over: changes of the tabs are recorded from now on. */
export function startTabHistory() {
  recording = true;
}

/** The tabs changed from `before` to `after` (called for every change of the tabs). */
export function noteTabsChanged(before: TabsState, after: TabsState, now = Date.now()) {
  if (!recording || applying || !H.layoutChanged(before, after)) return;
  const merge = now - lastAt < H.MERGE_MS;
  lastAt = now;
  setState((s) => ({ tabHistory: H.recordChange(s.tabHistory, before, merge) }));
}

const DONE = { undo: "タブの表示を元に戻しました", redo: "タブの表示をやり直しました" };
const NONE = { undo: "タブの表示を元に戻す操作はありません", redo: "タブの表示をやり直す操作はありません" };

/** Tab.Undo (`undo`) and Tab.Redo (`redo`). */
export function revertTabs(dir: "undo" | "redo") {
  const st = getState();
  const step = H.step(st.tabHistory, st.tabs, dir);
  if (!step) {
    setMessage(NONE[dir]);
    return;
  }
  const { tabs, reopened, closed } = H.applyLayout(st.tabs, step.target);
  const panes = withoutPanes(st.panes, closed);
  for (const t of reopened) panes[t.id] = emptyPane(getViewFor(t.location));
  applying = true;
  try {
    setState((s) => ({
      tabs,
      panes,
      tabHistory: step.history,
      mru: H.mruAfter(s.mru, closed, reopened),
    }));
  } finally {
    applying = false;
  }
  // The next change starts a step of its own.
  lastAt = -Infinity;
  // Tabs shown again are read again by the store listener; reopened tabs have no list yet.
  for (const t of reopened) void reloadPane(t.id);
  setMessage(DONE[dir]);
}
