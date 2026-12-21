import { describe, expect, it } from "vitest";
import {
  applyLayout,
  EMPTY_TAB_HISTORY,
  layoutChanged,
  layoutOf,
  mruAfter,
  recordChange,
  step,
  TAB_HISTORY_MAX,
  type TabHistory,
} from "./tabHistory";
import { addTab, clickTab, closeTabs, cycleCurrent, setLock, type Tab, type TabsState } from "./tabs";

function tab(id: string, shown = false): Tab {
  return {
    id,
    location: `C:\\${id}`,
    displayName: id,
    fsPath: `C:\\${id}`,
    shown,
    locked: false,
    back: [],
    forward: [],
  };
}

/** "a* b c*" (* = shown). */
function state(spec: string, current: string): TabsState {
  return { tabs: spec.split(" ").map((s) => tab(s.replace("*", ""), s.endsWith("*"))), currentId: current };
}

const spec = (s: TabsState) => s.tabs.map((t) => t.id + (t.shown ? "*" : "")).join(" ");

/** Undoes or redoes one step from `now`: the tabs after it and the history. */
function go(h: TabHistory, now: TabsState, dir: "undo" | "redo") {
  const s = step(h, now, dir)!;
  return { tabs: applyLayout(now, s.target).tabs, history: s.history };
}

describe("layoutChanged", () => {
  const four = state("a* b* c* d*", "a");

  it("counts opening, closing, moving, showing and hiding", () => {
    expect(layoutChanged(four, addTab(four, tab("e"), "open", "tail"))).toBe(true);
    expect(layoutChanged(four, closeTabs(four, ["b"], true).state)).toBe(true);
    expect(layoutChanged(four, state("b* a* c* d*", "a"))).toBe(true);
    expect(layoutChanged(four, clickTab(four, "b"))).toBe(true);
  });

  it("leaves out the current tab, locks and folders", () => {
    expect(layoutChanged(four, cycleCurrent(four, 1))).toBe(false);
    expect(layoutChanged(four, setLock(four, "a", true))).toBe(false);
    const moved = { ...four, tabs: four.tabs.map((t) => (t.id === "a" ? { ...t, location: "D:\\x" } : t)) };
    expect(layoutChanged(four, moved)).toBe(false);
  });
});

describe("undo and redo of the tab layout", () => {
  it("brings back the four shown tabs after a new tab was opened alone, and closes the new one", () => {
    const four = state("a* b* c* d*", "b");
    const alone = addTab(four, tab("e"), "open", "tail");
    expect(spec(alone)).toBe("a b c d e*");
    const h = recordChange(EMPTY_TAB_HISTORY, four, false);

    const undone = go(h, alone, "undo");
    expect(spec(undone.tabs)).toBe("a* b* c* d*");
    expect(undone.tabs.currentId).toBe("b");
    expect(applyLayout(alone, h.undo[0]).closed.map((t) => t.id)).toEqual(["e"]);

    const redone = go(undone.history, undone.tabs, "redo");
    expect(spec(redone.tabs)).toBe("a b c d e*");
    expect(redone.tabs.currentId).toBe("e");
    // And undo again.
    expect(spec(go(redone.history, redone.tabs, "undo").tabs)).toBe("a* b* c* d*");
  });

  it("opens closed tabs again as they were", () => {
    const before = state("a* b* c", "a");
    const withHistory = {
      ...before,
      tabs: before.tabs.map((t) => (t.id === "b" ? { ...t, back: ["C:\\old"] } : t)),
    };
    const after = closeTabs(withHistory, ["b", "c"], true).state;
    const h = recordChange(EMPTY_TAB_HISTORY, withHistory, false);
    const { tabs, reopened, closed } = applyLayout(after, step(h, after, "undo")!.target);
    expect(spec(tabs)).toBe("a* b* c");
    expect(reopened.map((t) => t.id)).toEqual(["b", "c"]);
    expect(reopened[0].back).toEqual(["C:\\old"]);
    expect(closed).toEqual([]);
  });

  it("keeps the folder and lock a tab has now", () => {
    const before = state("a* b*", "a");
    const after = {
      tabs: [
        { ...before.tabs[0], shown: true, location: "D:\\moved", locked: true },
        { ...before.tabs[1], shown: false },
      ],
      currentId: "a",
    };
    const { tabs } = applyLayout(after, layoutOf(before));
    expect(tabs.tabs[0]).toMatchObject({ location: "D:\\moved", locked: true, shown: true });
    expect(tabs.tabs[1].shown).toBe(true);
  });

  it("merges changes close together into one step, and forgets the redo on a new change", () => {
    const s1 = state("a*", "a");
    const s2 = state("a b*", "b");
    const s3 = state("a b c*", "c");
    let h = recordChange(EMPTY_TAB_HISTORY, s1, false);
    h = recordChange(h, s2, true);
    expect(h.undo.map((l) => l.tabs.length)).toEqual([1]);

    const undone = go(h, s3, "undo");
    expect(undone.history.redo).toHaveLength(1);
    const again = recordChange(undone.history, undone.tabs, false);
    expect(again.redo).toEqual([]);
    expect(step(again, undone.tabs, "redo")).toBeNull();
  });

  it("keeps at most TAB_HISTORY_MAX steps", () => {
    let h = EMPTY_TAB_HISTORY;
    for (let i = 0; i < TAB_HISTORY_MAX + 5; i++) h = recordChange(h, state(`t${i}*`, `t${i}`), false);
    expect(h.undo).toHaveLength(TAB_HISTORY_MAX);
    expect(h.undo[0].currentId).toBe("t5");
  });

  it("has nothing to go to on an empty history", () => {
    expect(step(EMPTY_TAB_HISTORY, state("a*", "a"), "undo")).toBeNull();
    expect(step(EMPTY_TAB_HISTORY, state("a*", "a"), "redo")).toBeNull();
  });
});

describe("mruAfter", () => {
  it("takes reopened folders out and puts closed ones in front", () => {
    expect(mruAfter(["C:\\x", "c:\\b", "C:\\y"], [tab("e")], [tab("b")])).toEqual(["C:\\e", "C:\\x", "C:\\y"]);
  });
});
