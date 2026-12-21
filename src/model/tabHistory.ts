// The history of the tab layout: Tab.Undo / Tab.Redo. Spec: docs/spec/tabs.md「タブの表示を元に戻す」

import { sameLocation } from "./paths";
import { addToMru } from "./session";
import { normalize, type Tab, type TabsState } from "./tabs";

/** The tabs as they stood: which, in what order, which shown, and the current one. */
export interface Layout {
  tabs: Tab[];
  currentId: string | null;
}

export interface TabHistory {
  /** Layouts to go back to, oldest first. */
  undo: Layout[];
  /** Layouts that were undone, oldest first. */
  redo: Layout[];
}

export const EMPTY_TAB_HISTORY: TabHistory = { undo: [], redo: [] };

export const TAB_HISTORY_MAX = 30;

/** Changes that follow one another within this time are one step (several tabs opened at once). */
export const MERGE_MS = 500;

export const layoutOf = (s: TabsState): Layout => ({ tabs: s.tabs, currentId: s.currentId });

/**
 * Whether the change from `a` to `b` is recorded: tabs opened or closed, moved, shown or hidden.
 * A change of the current tab only, a lock, or a folder change inside a pane is not.
 */
export function layoutChanged(a: TabsState, b: TabsState): boolean {
  return a.tabs.length !== b.tabs.length || a.tabs.some((t, i) => t.id !== b.tabs[i].id || t.shown !== b.tabs[i].shown);
}

const keepLast = (list: Layout[]) => list.slice(-TAB_HISTORY_MAX);

/**
 * Records the layout `before` a change. With `merge` the change goes on from the one recorded
 * last, which already holds the layout to go back to. Either way nothing can be redone after it.
 */
export function recordChange(h: TabHistory, before: TabsState, merge: boolean): TabHistory {
  if (merge && h.undo.length) return h.redo.length ? { ...h, redo: [] } : h;
  return { undo: keepLast([...h.undo, layoutOf(before)]), redo: [] };
}

/**
 * One step of undo (`dir` "undo") or redo: the layout to go to, and the history after it (the
 * layout left goes to the other list). Null when there is nothing to go to.
 */
export function step(
  h: TabHistory,
  current: TabsState,
  dir: "undo" | "redo",
): { target: Layout; history: TabHistory } | null {
  const from = dir === "undo" ? h.undo : h.redo;
  const target = from[from.length - 1];
  if (!target) return null;
  const rest = from.slice(0, -1);
  const other = keepLast([...(dir === "undo" ? h.redo : h.undo), layoutOf(current)]);
  return { target, history: dir === "undo" ? { undo: rest, redo: other } : { undo: other, redo: rest } };
}

/**
 * The tabs after going to `target`. A tab still open keeps its folder, lock and history, and
 * takes its place and shown state from `target`. `reopened` are the tabs of `target` that were
 * closed since (opened again as they were), `closed` the tabs open now that `target` does not have.
 */
export function applyLayout(current: TabsState, target: Layout): { tabs: TabsState; reopened: Tab[]; closed: Tab[] } {
  const open = new Map(current.tabs.map((t) => [t.id, t]));
  const wanted = new Set(target.tabs.map((t) => t.id));
  const tabs = target.tabs.map((t) => {
    const now = open.get(t.id);
    return now ? { ...now, shown: t.shown } : t;
  });
  return {
    tabs: normalize({ tabs, currentId: target.currentId }),
    reopened: target.tabs.filter((t) => !open.has(t.id)),
    closed: current.tabs.filter((t) => !wanted.has(t.id)),
  };
}

/** The closed-folder list after `closed` were closed and `reopened` opened again. */
export function mruAfter(mru: string[], closed: Tab[], reopened: Tab[]): string[] {
  let list = mru;
  for (const t of reopened) {
    const i = list.findIndex((m) => sameLocation(m, t.location));
    if (i >= 0) list = list.filter((_, j) => j !== i);
  }
  return addToMru(
    list,
    closed.map((t) => t.location),
  );
}
