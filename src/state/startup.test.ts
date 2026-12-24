import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));
vi.mock("../api/backend", () => ({
  backend: {
    listFolder: vi.fn(async (location: string) => ({
      folder: { location, displayName: location, fsPath: location },
      entries: [],
    })),
    diskFree: vi.fn(async () => null),
    watchFolders: vi.fn(async () => {}),
  },
}));

import { backend } from "../api/backend";
import type { FolderInfo } from "../api/types";
import { toggleShown, type Tab } from "../model/tabs";
import { folderChanged, subscribe } from "./startup";
import { setTabs } from "./tabActions";
import { emptyPane, getState, setState } from "./store";

function tab(id: string, shown: boolean): Tab {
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

function loadedPane(id: string) {
  const folder = { location: `C:\\${id}`, displayName: id, fsPath: `C:\\${id}` } as FolderInfo;
  return { ...emptyPane(), folder };
}

describe("showing a hidden tab", () => {
  let unsubscribe = () => {};
  afterEach(() => unsubscribe());

  it("reads its folder again exactly once", async () => {
    setState({
      tabs: { tabs: [tab("a", true), tab("b", false)], currentId: "a" },
      panes: { a: loadedPane("a"), b: loadedPane("b") },
    });
    unsubscribe = subscribe();
    vi.mocked(backend.listFolder).mockClear();

    setTabs((s) => toggleShown(s, "b"));
    await vi.waitFor(() => expect(getState().panes.b.loading).toBe(false));

    expect(backend.listFolder).toHaveBeenCalledTimes(1);
    expect(vi.mocked(backend.listFolder).mock.calls[0][0]).toBe("C:\\b");
  });
});

describe("a folder that changed", () => {
  it("is read again by its shown panes, not by hidden ones", async () => {
    const same = (id: string, shown: boolean) => ({ ...tab(id, shown), location: "C:\\x" });
    const pane = () => loadedPane("x");
    setState({
      tabs: { tabs: [same("a", true), same("b", false), tab("c", true)], currentId: "a" },
      panes: { a: pane(), b: pane(), c: loadedPane("c") },
    });
    vi.mocked(backend.listFolder).mockClear();

    folderChanged("c:\\X");
    await vi.waitFor(() => expect(getState().panes.a.loading).toBe(false));

    expect(vi.mocked(backend.listFolder).mock.calls.map((c) => c[0])).toEqual(["C:\\x"]);
  });
});
