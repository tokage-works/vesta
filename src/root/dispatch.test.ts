// Scenarios through the root: an input goes in, the state is looked at.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));
/** Names of the files each folder lists (none unless a test says so). */
const listed = vi.hoisted(() => new Map<string, string[]>());

vi.mock("../api/backend", () => ({
  backend: {
    listFolder: vi.fn(async (location: string) => ({
      folder: { location, displayName: location, fsPath: location },
      entries: (listed.get(location) ?? []).map((name) => ({
        name,
        location: `${location}\\${name}`,
        isFolder: false,
        isLink: false,
      })),
    })),
    // A name with a dot is a file in the folder before its last "\".
    resolveLocation: vi.fn(async (input: string) => {
      const folder = (location: string) => ({
        location,
        displayName: location,
        fsPath: location,
        parent: null,
        syncRoot: false,
        syncRootPath: null,
      });
      if (!input.includes(".")) return { kind: "folder", folder: folder(input) };
      return { kind: "file", location: input, parent: folder(input.slice(0, input.lastIndexOf("\\"))) };
    }),
    openItems: vi.fn(async () => {}),
    openLink: vi.fn(async () => {}),
    diskFree: vi.fn(async () => null),
    watchFolders: vi.fn(async () => {}),
    writeState: vi.fn(async () => {}),
    clipboardGetFiles: vi.fn(async () => null),
    startDrag: vi.fn(async () => {}),
    showContextMenu: vi.fn(async () => null),
    keyState: vi.fn(async () => ({ ctrl: false, shift: false, alt: false })),
    closeExplorerTabs: vi.fn(async () => 0),
    addDefaultItems: vi.fn(async () => ({ added: 0, failed: [] })),
    fileOp: vi.fn(async () => ({ created: [], undoable: true, aborted: false, done: true, replaced: false })),
  },
}));

import { backend } from "../api/backend";
import type { Entry, FolderInfo } from "../api/types";
import { useConfig } from "../config/store";
import type { MenuItem } from "../config/types";
import { OPEN_GATE } from "../model/gate";
import { EMPTY_TAB_HISTORY } from "../model/tabHistory";
import type { Tab } from "../model/tabs";
import { subscribe } from "../state/startup";
import { DEFAULT_OPTIONS, emptyPane, getState, modeIn, setState, type PaneState } from "../state/store";
import { startTabHistory } from "../state/tabHistory";
import { dispatch } from "./dispatch";
import { keyDown, keyUp, pointerDown, windowBlur, type KeyInput } from "./keys";

function tab(id: string, shown = true): Tab {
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

const entry = (name: string): Entry =>
  ({
    name,
    location: `C:\\a\\${name}`,
    isFolder: false,
    isLink: false,
    size: 1,
    modified: null,
    typeName: "",
    hidden: false,
  }) as Entry;

function pane(id: string, names: string[] = []): PaneState {
  const folder = { location: `C:\\${id}`, displayName: id, fsPath: `C:\\${id}`, parent: "C:\\" } as FolderInfo;
  return { ...emptyPane(), folder, entries: names.map(entry) };
}

const loc = (name: string) => `C:\\a\\${name}`;
const grid = { columns: 1, page: 5, horizontal: false };
const none = { ctrl: false, shift: false, alt: false };

function key(k: string, more: Partial<KeyInput> = {}): KeyInput {
  return {
    key: k,
    code: k.length === 1 ? `Key${k.toUpperCase()}` : k,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    repeat: false,
    inText: false,
    field: null,
    composing: false,
    inList: true,
    at: { x: 100, y: 100 },
    ...more,
  };
}

const MENU: MenuItem[] = [
  { text: "ファイル(_F)", children: [{ text: "閉じる", command: "Current.Close" }] },
  { text: "編集(_E)", children: [{ text: "すべて選択", command: "Current.SelectAll" }] },
];

beforeEach(() => {
  vi.clearAllMocks();
  listed.clear();
  windowBlur(); // forgets a half-pressed Alt of the test before
  setState({
    tabs: { tabs: [tab("a"), tab("b", false)], currentId: "a" },
    panes: { a: pane("a", ["x.txt", "y.txt", "z.txt"]), b: pane("b") },
    options: DEFAULT_OPTIONS,
    dialog: null,
    popup: null,
    menuBarHot: null,
    addressEditing: null,
    native: false,
    focus: null,
    gate: OPEN_GATE,
    message: null,
    layout: {
      menuBar: [
        { x: 0, y: 20 },
        { x: 60, y: 20 },
      ],
      listWidths: {},
    },
  });
  useConfig.setState({
    menu: MENU,
    tool: [],
    status: [],
    link: [],
    keyForm: [{ modifier: "C", key: "W", item: { command: "Current.Close" } }],
    keyFolder: [
      { modifier: "", key: "delete", item: { command: "Current.Paste" } },
      { modifier: "", key: "F2", item: { command: "Current.Rename" } },
      { modifier: "C", key: "M", item: { text: "menu", children: [{ text: "one", command: "Current.SelectAll" }] } },
    ],
  });
});

const tabIds = () => getState().tabs.tabs.map((t) => t.id);
const selected = () => [...getState().panes.a.selected].map((l) => l.split("\\").pop()).sort();

describe("keys", () => {
  it("runs a key binding when nothing is in front of the panes", () => {
    expect(keyDown(key("w", { ctrlKey: true }))).toBe(true);
    expect(tabIds()).toEqual(["b"]);
  });

  it("leaves keys without a binding to whoever has the focus", () => {
    expect(keyDown(key("ArrowDown"))).toBe(false);
  });

  it("does not run bindings while typing in a text field", () => {
    expect(keyDown(key("w", { ctrlKey: true, inText: true }))).toBe(false);
    setState({ addressEditing: "a" });
    expect(keyDown(key("w", { ctrlKey: true }))).toBe(false);
    expect(tabIds()).toEqual(["a", "b"]);
  });

  it("uses the folder bindings only when the focus is in a list", () => {
    expect(keyDown(key("Delete", { code: "Delete", inList: false }))).toBe(false);
    expect(keyDown(key("Delete", { code: "Delete" }))).toBe(true);
  });

  it("opens the menu bound to a key where the root was told", () => {
    expect(keyDown(key("m", { ctrlKey: true, at: { x: 7, y: 9 } }))).toBe(true);
    expect(getState().popup).toMatchObject({ x: 7, y: 9 });
    expect(modeIn(getState()).kind).toBe("popup");
  });

  it("does not repeat a file operation for a held-down key", async () => {
    keyDown(key("Delete", { code: "Delete", repeat: true }));
    await Promise.resolve();
    expect(backend.clipboardGetFiles).not.toHaveBeenCalled();
    keyDown(key("Delete", { code: "Delete" }));
    await vi.waitFor(() => expect(backend.clipboardGetFiles).toHaveBeenCalledTimes(1));
  });
});

describe("dialog", () => {
  beforeEach(() => setState({ dialog: { kind: "pattern", initial: "*" } }));

  it("keeps key bindings from running behind it", () => {
    expect(keyDown(key("w", { ctrlKey: true }))).toBe(false);
    expect(tabIds()).toEqual(["a", "b"]);
  });

  it("closes on Escape and gives the focus back to the list", () => {
    expect(keyDown(key("Escape"))).toBe(true);
    expect(getState().dialog).toBeNull();
    expect(getState().focus).toMatchObject({ paneId: "a", target: "list" });
  });

  it("leaves Enter to its field, except where there is no OK button", () => {
    expect(keyDown(key("Enter"))).toBe(false);
    setState({ dialog: { kind: "about" } });
    expect(keyDown(key("Enter"))).toBe(true);
    expect(getState().dialog).toBeNull();
  });

  it("acts on what was confirmed, after closing", () => {
    dispatch({ type: "dialog.confirm", text: "y*", mods: none });
    expect(getState().dialog).toBeNull();
    expect(selected()).toEqual(["y.txt"]);
  });

  it("ignores Alt alone and commands from the bars", () => {
    keyDown(key("Alt", { altKey: true }));
    expect(keyUp("Alt")).toBe(false);
    dispatch({ type: "item", item: { command: "Current.Close" }, mods: none });
    expect(tabIds()).toEqual(["a", "b"]);
  });

  it("opens an About link only while the About dialog is shown", async () => {
    dispatch({ type: "about.link", link: "site" });
    setState({ dialog: null });
    dispatch({ type: "about.link", link: "x" });
    await Promise.resolve();
    expect(backend.openLink).not.toHaveBeenCalled();
    setState({ dialog: { kind: "about" } });
    dispatch({ type: "about.link", link: "booth" });
    expect(backend.openLink).toHaveBeenCalledWith("booth");
    expect(getState().dialog).toMatchObject({ kind: "about" });
  });
});

describe("Current.NewFolder", () => {
  const run = () => dispatch({ type: "item", item: { command: "Current.NewFolder" }, mods: none });

  it("asks for the name, starting with 新しいフォルダー", () => {
    run();
    expect(getState().dialog).toMatchObject({ kind: "newFolder", initial: "新しいフォルダー" });
  });

  it("starts with the NewFolderName option, today's date put in", () => {
    setState({ options: { ...DEFAULT_OPTIONS, NewFolderName: "{yyMMdd}_" } });
    run();
    expect(getState().dialog?.initial).toMatch(/^\d{6}_$/);
  });

  it("makes the folder once the name is confirmed, and nothing for an empty name", async () => {
    run();
    dispatch({ type: "dialog.confirm", text: "", mods: none });
    run();
    dispatch({ type: "dialog.confirm", text: " 2026.12 ", mods: none });
    expect(getState().dialog).toBeNull();
    await vi.waitFor(() =>
      expect(backend.fileOp).toHaveBeenCalledWith({ kind: "newFolder", parent: "C:\\a", name: "2026.12" }),
    );
    expect(backend.fileOp).toHaveBeenCalledTimes(1);
  });
});

describe("default items dialog", () => {
  const additions = [
    { id: "menu.xml|command:A", file: "menu.xml", label: "A", placeable: true },
    { id: "menu.xml|command:B", file: "menu.xml", label: "B", placeable: false },
    { id: "keyboard-form.xml|bind:C+;:command:Text.Date", file: "keyboard-form.xml", label: "C", placeable: true },
  ];
  beforeEach(() => setState({ dialog: { kind: "defaults", additions } }));

  it("adds the checked items", async () => {
    dispatch({ type: "dialog.chosen", chosen: [0, 2] });
    expect(getState().dialog).toBeNull();
    await vi.waitFor(() => expect(backend.addDefaultItems).toHaveBeenCalledWith([additions[0].id, additions[2].id]));
  });

  it("adds nothing when none is checked", async () => {
    dispatch({ type: "dialog.chosen", chosen: [] });
    await Promise.resolve();
    expect(backend.addDefaultItems).not.toHaveBeenCalled();
  });
});

describe("a file given as a location", () => {
  const paneOf = (location: string) => {
    const s = getState();
    const t = s.tabs.tabs.find((x) => x.location === location);
    return t ? { id: t.id, pane: s.panes[t.id] } : undefined;
  };
  const selectedIn = (location: string) => [...(paneOf(location)?.pane.selected ?? [])];

  beforeEach(() => {
    listed.set("C:\\a", ["x.txt", "y.txt", "z.txt"]);
    listed.set("C:\\b", ["f.txt", "g.txt"]);
    listed.set("C:\\new", ["e.txt", "f.txt"]);
  });

  it("File.Open opens the folder it is in, in a new current tab, with the file selected", async () => {
    setState({ dialog: { kind: "location" } });
    dispatch({ type: "dialog.confirm", text: "C:\\new\\f.txt", mods: none });
    await vi.waitFor(() => expect(selectedIn("C:\\new")).toEqual(["C:\\new\\f.txt"]));
    expect(getState().tabs.currentId).toBe(paneOf("C:\\new")?.id);
    expect(paneOf("C:\\new")?.pane.cursor).toBe("C:\\new\\f.txt");
    expect(backend.openItems).not.toHaveBeenCalled();
  });

  it("File.Open uses the tab already open on that folder", async () => {
    setState({ dialog: { kind: "location" } });
    dispatch({ type: "dialog.confirm", text: "C:\\b\\g.txt", mods: none });
    await vi.waitFor(() => expect(selectedIn("C:\\b")).toEqual(["C:\\b\\g.txt"]));
    expect(tabIds()).toEqual(["a", "b"]);
    expect(getState().tabs.currentId).toBe("b");
  });

  it("selects the listed item even when typed in another case", async () => {
    setState({ dialog: { kind: "location" } });
    dispatch({ type: "dialog.confirm", text: "C:\\new\\F.TXT", mods: none });
    await vi.waitFor(() => expect(selectedIn("C:\\new")).toEqual(["C:\\new\\f.txt"]));
  });

  it("the address bar only selects a file of the folder the pane shows", async () => {
    dispatch({ type: "address.commit", id: "a", text: "C:\\a\\y.txt", mods: none });
    await vi.waitFor(() => expect(selectedIn("C:\\a")).toEqual(["C:\\a\\y.txt"]));
    expect(tabIds()).toEqual(["a", "b"]);
    expect(backend.openItems).not.toHaveBeenCalled();
  });

  it("Current.Go.Location moves the pane to the file's folder and selects the file", async () => {
    setState({ dialog: { kind: "goLocation" } });
    dispatch({ type: "dialog.confirm", text: "C:\\new\\e.txt", mods: none });
    await vi.waitFor(() => expect(getState().panes.a.selected).toEqual(new Set(["C:\\new\\e.txt"])));
    expect(getState().tabs.tabs.find((t) => t.id === "a")?.location).toBe("C:\\new");
    expect(tabIds()).toEqual(["a", "b"]);
  });

  it("a link bar item still runs a file", async () => {
    dispatch({ type: "item", item: { path: "C:\\new\\f.txt" }, mods: none });
    await vi.waitFor(() => expect(backend.openItems).toHaveBeenCalledWith(["C:\\new\\f.txt"]));
    expect(tabIds()).toEqual(["a", "b"]);
  });
});

describe("Explorer.Import dialog", () => {
  const explorerTab = (hwnd: number, location: string) => ({
    hwnd,
    folder: { location, displayName: location, fsPath: location, parent: null, syncRoot: false, syncRootPath: null },
  });
  // Rows: new, other ("C:\a" is open in Vesta: a duplicate).
  const tabs = [explorerTab(1, "C:\\a"), explorerTab(1, "C:\\new"), explorerTab(2, "C:\\other")];
  beforeEach(() => setState({ dialog: { kind: "explorer", explorer: tabs } }));

  it("adds the chosen folders beside what is shown, and closes their Explorer tabs and the duplicates", async () => {
    dispatch({ type: "dialog.chosen", chosen: [0] });
    expect(getState().dialog).toBeNull();
    await vi.waitFor(() => expect(backend.closeExplorerTabs).toHaveBeenCalledTimes(1));
    expect(backend.closeExplorerTabs).toHaveBeenCalledWith([
      { hwnd: 1, location: "C:\\a" },
      { hwnd: 1, location: "C:\\new" },
    ]);
    const after = getState().tabs;
    expect(after.tabs.map((t) => t.location)).toEqual(["C:\\a", "C:\\b", "C:\\new"]);
    expect(after.currentId).toBe("a");
    expect(after.tabs.filter((t) => t.shown).map((t) => t.location)).toEqual(["C:\\a", "C:\\new"]);
  });

  it("with no row chosen, closes only the Explorer tabs open in Vesta", async () => {
    dispatch({ type: "dialog.chosen", chosen: [] });
    await vi.waitFor(() => expect(backend.closeExplorerTabs).toHaveBeenCalledTimes(1));
    expect(backend.closeExplorerTabs).toHaveBeenCalledWith([{ hwnd: 1, location: "C:\\a" }]);
    expect(tabIds()).toEqual(["a", "b"]);
  });
});

describe("popup menu", () => {
  it("closes before the chosen item acts, and the list gets the focus back", () => {
    const order: string[] = [];
    const item = { text: "x", onSelect: () => order.push(getState().popup ? "open" : "closed") };
    dispatch({ type: "menu.open", items: [item], at: { x: 1, y: 2 } });
    expect(getState().popup).toMatchObject({ x: 1, y: 2 });
    dispatch({ type: "menu.select", item, mods: none });
    expect(order).toEqual(["closed"]);
    expect(getState().focus).toMatchObject({ paneId: "a", target: "list" });
  });

  it("closes on a press outside it, not on one inside", () => {
    dispatch({ type: "menu.open", items: [{ text: "x" }], at: { x: 0, y: 0 } });
    pointerDown(true, false);
    expect(getState().popup).not.toBeNull();
    pointerDown(false, false);
    expect(getState().popup).toBeNull();
  });

  it("closes when the window loses the focus", () => {
    dispatch({ type: "menu.open", items: [{ text: "x" }], at: { x: 0, y: 0 } });
    windowBlur();
    expect(getState().popup).toBeNull();
  });

  it("keeps the keys for itself", () => {
    dispatch({ type: "menu.open", items: [{ text: "x" }], at: { x: 0, y: 0 } });
    expect(keyDown(key("w", { ctrlKey: true }))).toBe(false);
    expect(tabIds()).toEqual(["a", "b"]);
  });
});

describe("menu bar", () => {
  const pressAlt = () => {
    keyDown(key("Alt", { altKey: true }));
    return keyUp("Alt");
  };

  it("is highlighted by Alt alone, and left by Alt again or a press of the mouse", () => {
    expect(pressAlt()).toBe(true);
    expect(getState().menuBarHot).toBe(0);
    pressAlt();
    expect(getState().menuBarHot).toBeNull();
    pressAlt();
    pointerDown(false, false);
    expect(getState().menuBarHot).toBeNull();
  });

  it("is not highlighted when Alt was used with another key", () => {
    keyDown(key("Alt", { altKey: true }));
    keyDown(key("x", { altKey: true }));
    expect(keyUp("Alt")).toBe(false);
    expect(getState().menuBarHot).toBeNull();
  });

  it("moves with the arrows and opens the menu where the bar said its item is", () => {
    pressAlt();
    expect(keyDown(key("ArrowRight"))).toBe(true);
    expect(getState().menuBarHot).toBe(1);
    expect(keyDown(key("Enter"))).toBe(true);
    expect(getState().popup).toMatchObject({ owner: "menu:1", x: 60, y: 20, byMouse: false });
    expect(getState().menuBarHot).toBeNull();
  });

  it("opens a menu with Alt+letter, replacing another popup", () => {
    dispatch({ type: "menu.open", items: [{ text: "x" }], at: { x: 5, y: 5 }, owner: "link:0" });
    expect(keyDown(key("e", { altKey: true }))).toBe(true);
    expect(getState().popup?.owner).toBe("menu:1");
  });

  it("goes to the neighbouring menu, and toggles with the mouse", () => {
    dispatch({ type: "menubar.press", index: 0 });
    expect(getState().popup).toMatchObject({ owner: "menu:0", byMouse: true });
    dispatch({ type: "menu.sibling", dir: -1 });
    expect(getState().popup?.owner).toBe("menu:1");
    dispatch({ type: "menubar.hover", index: 0 });
    expect(getState().popup?.owner).toBe("menu:0");
    dispatch({ type: "menubar.press", index: 0 });
    expect(getState().popup).toBeNull();
  });

  it("closes an open menu on Alt alone", () => {
    dispatch({ type: "menubar.press", index: 0 });
    pressAlt();
    expect(getState().popup).toBeNull();
    expect(getState().menuBarHot).toBeNull();
  });

  it("comes back with Alt alone when it is hidden", () => {
    setState({ options: { ...DEFAULT_OPTIONS, MenuVisible: false } });
    expect(keyDown(key("f", { altKey: true }))).toBe(false);
    pressAlt();
    expect(getState().options.MenuVisible).toBe(true);
    expect(getState().menuBarHot).toBeNull();
  });
});

describe("list", () => {
  it("selects on a press, toggles with Ctrl", () => {
    dispatch({ type: "list.press", id: "a", item: loc("x.txt"), mods: { ctrl: false, shift: false } });
    dispatch({ type: "list.press", id: "a", item: loc("z.txt"), mods: { ctrl: true, shift: false } });
    expect(selected()).toEqual(["x.txt", "z.txt"]);
  });

  it("keeps the selection while a selected item is pressed, and collapses it when released without a drag", () => {
    setState({
      panes: { ...getState().panes, a: { ...getState().panes.a, selected: new Set([loc("x.txt"), loc("y.txt")]) } },
    });
    dispatch({ type: "list.press", id: "a", item: loc("y.txt"), mods: { ctrl: false, shift: false } });
    expect(selected()).toEqual(["x.txt", "y.txt"]);
    expect(getState().panes.a.cursor).toBe(loc("y.txt"));
    dispatch({ type: "list.release", id: "a", item: loc("y.txt") });
    expect(selected()).toEqual(["y.txt"]);
  });

  it("drags the whole selection, and does not collapse it afterwards", async () => {
    setState({
      panes: { ...getState().panes, a: { ...getState().panes.a, selected: new Set([loc("x.txt"), loc("y.txt")]) } },
    });
    dispatch({ type: "list.press", id: "a", item: loc("y.txt"), mods: { ctrl: false, shift: false } });
    dispatch({ type: "list.drag", id: "a", item: loc("y.txt"), button: "left" });
    expect(backend.startDrag).toHaveBeenCalledWith([loc("x.txt"), loc("y.txt")]);
    expect(modeIn(getState()).kind).toBe("native");
    dispatch({ type: "list.release", id: "a", item: loc("y.txt") });
    expect(selected()).toEqual(["x.txt", "y.txt"]);
    await vi.waitFor(() => expect(getState().native).toBe(false));
  });

  it("does not drag an item that Ctrl has just taken out of the selection", () => {
    setState({ panes: { ...getState().panes, a: { ...getState().panes.a, selected: new Set([loc("x.txt")]) } } });
    dispatch({ type: "list.press", id: "a", item: loc("x.txt"), mods: { ctrl: true, shift: false } });
    dispatch({ type: "list.drag", id: "a", item: loc("x.txt"), button: "left" });
    expect(backend.startDrag).not.toHaveBeenCalled();
  });

  it("selects what a right-button drag starts on", () => {
    dispatch({ type: "list.drag", id: "a", item: loc("z.txt"), button: "right" });
    expect(selected()).toEqual(["z.txt"]);
    expect(backend.startDrag).toHaveBeenCalledWith([loc("z.txt")]);
  });

  it("does not open the context menu while a drag has the input", () => {
    setState({ native: true });
    dispatch({ type: "list.context", id: "a", item: loc("x.txt"), at: { x: 1, y: 1 } });
    expect(backend.showContextMenu).not.toHaveBeenCalled();
  });

  it("opens the Shell menu for the selection, or for the folder on empty space", () => {
    dispatch({ type: "list.context", id: "a", item: loc("x.txt"), at: { x: 3, y: 4 } });
    expect(backend.showContextMenu).toHaveBeenCalledWith("C:\\a", [loc("x.txt")], 3, 4);
    expect(selected()).toEqual(["x.txt"]);
  });

  it("moves the cursor, toggles with Space and jumps to a typed letter", () => {
    dispatch({ type: "list.key", id: "a", key: "ArrowDown", mods: none, grid });
    expect(getState().panes.a.cursor).toBe(loc("x.txt"));
    dispatch({ type: "list.key", id: "a", key: "ArrowDown", mods: { ...none, ctrl: true }, grid });
    expect(getState().panes.a.cursor).toBe(loc("y.txt"));
    dispatch({ type: "list.key", id: "a", key: " ", mods: none, grid });
    expect(selected()).toEqual(["x.txt", "y.txt"]);
    dispatch({ type: "list.key", id: "a", key: "z", mods: none, grid });
    expect(selected()).toEqual(["z.txt"]);
  });

  it("replaces the selection with what the marquee covers", () => {
    dispatch({ type: "list.press", id: "a", item: loc("x.txt"), mods: { ctrl: false, shift: false } });
    dispatch({ type: "list.pressEmpty", id: "a", additive: false });
    expect(selected()).toEqual([]);
    dispatch({ type: "list.marquee", id: "a", items: [loc("y.txt"), loc("z.txt")] });
    expect(selected()).toEqual(["y.txt", "z.txt"]);
  });

  it("changes the selected part of the name when the rename key is pressed again", () => {
    const f2 = (more: Partial<KeyInput> = {}) => keyDown(key("F2", { code: "F2", ...more }));
    dispatch({ type: "list.press", id: "a", item: loc("x.txt"), mods: { ctrl: false, shift: false } });
    expect(f2()).toBe(true);
    expect(getState().panes.a).toMatchObject({ renaming: loc("x.txt"), renamePart: "base" });
    // The focus is now in the rename box: a text field inside the list.
    expect(f2({ inText: true })).toBe(true);
    expect(getState().panes.a.renamePart).toBe("ext");
    expect(f2({ inText: true })).toBe(true);
    expect(getState().panes.a).toMatchObject({ renaming: loc("x.txt"), renamePart: "base" });
    // No other binding runs while the name is edited.
    expect(keyDown(key("Delete", { code: "Delete", inText: true }))).toBe(false);
    expect(keyDown(key("w", { ctrlKey: true, inText: true }))).toBe(false);
    expect(tabIds()).toEqual(["a", "b"]);
  });

  it("starts with the whole name selected when the option says so", () => {
    setState({ options: { ...DEFAULT_OPTIONS, RenameExtension: false } });
    dispatch({ type: "list.press", id: "a", item: loc("x.txt"), mods: { ctrl: false, shift: false } });
    keyDown(key("F2", { code: "F2" }));
    expect(getState().panes.a.renamePart).toBe("all");
    keyDown(key("F2", { code: "F2", inText: true }));
    expect(getState().panes.a.renamePart).toBe("ext");
  });

  describe("in a text field", () => {
    /** A field as the root sees it, keeping what the commands write into it. */
    function field(value = "") {
      const f = {
        id: 1,
        value,
        selStart: value.length,
        selEnd: value.length,
        replace(start: number, end: number, text: string) {
          f.value = f.value.slice(0, start) + text + f.value.slice(end);
          f.selStart = f.selEnd = start + text.length;
        },
      };
      return f;
    }
    const semicolon = (f: ReturnType<typeof field>, more: Partial<KeyInput> = {}) =>
      keyDown(key(";", { code: "Semicolon", ctrlKey: true, inText: true, inList: false, field: f, ...more }));
    const altUp = (more: Partial<KeyInput> = {}) => keyDown(key("ArrowUp", { code: "ArrowUp", altKey: true, ...more }));

    beforeEach(() => {
      useConfig.setState({
        keyForm: [
          { modifier: "C", key: "W", item: { command: "Current.Close" } },
          { modifier: "A", key: "↑", item: { command: "Current.Close" } },
          { modifier: "A", key: "↑", item: { command: "Text.Date.Next" } },
          { modifier: "C", key: ";", item: { command: "Text.Date" } },
        ],
      });
    });

    it("runs the text bindings, and only those", async () => {
      const f = field("x_");
      expect(semicolon(f)).toBe(true);
      await vi.waitFor(() => expect(f.value).toMatch(/^x_\d{6}$/));
      // Right after the date, Alt+↑ moves it; once something is typed, the key is the field's.
      const before = f.value;
      expect(altUp({ inText: true, inList: false, field: f })).toBe(true);
      await vi.waitFor(() => expect(f.value).not.toBe(before));
      f.replace(f.value.length, f.value.length, "a");
      expect(altUp({ inText: true, inList: false, field: f })).toBe(false);
      expect(tabIds()).toEqual(["a", "b"]);
      // The same key does something else outside the field.
      expect(altUp()).toBe(true);
      expect(tabIds()).toEqual(["b"]);
    });

    it("runs them while a name is edited and in a dialog", async () => {
      setState({ panes: { ...getState().panes, a: { ...getState().panes.a, renaming: loc("x.txt") } } });
      const f = field();
      expect(semicolon(f, { inList: true })).toBe(true);
      await vi.waitFor(() => expect(f.value).toMatch(/^\d{6}$/));
      setState({ dialog: { kind: "newFile" } });
      const g = field();
      expect(semicolon(g)).toBe(true);
      await vi.waitFor(() => expect(g.value).toMatch(/^\d{6}$/));
    });

    it("leaves the key to a Japanese conversion", () => {
      const f = field();
      expect(semicolon(f, { composing: true })).toBe(false);
      expect(f.value).toBe("");
    });

    it("does nothing in a list", () => {
      expect(keyDown(key(";", { code: "Semicolon", ctrlKey: true }))).toBe(false);
    });
  });

  it("ends a rename once, and gives the focus back to the list", () => {
    setState({ panes: { ...getState().panes, a: { ...getState().panes.a, renaming: loc("x.txt") } } });
    expect(modeIn(getState())).toEqual({ kind: "edit", paneId: "a", field: "rename" });
    dispatch({ type: "rename.end", id: "a", item: loc("x.txt"), name: null, refocus: true });
    expect(getState().panes.a.renaming).toBeNull();
    expect(getState().focus).toMatchObject({ paneId: "a", target: "list" });
    const seq = getState().focus?.seq;
    dispatch({ type: "rename.end", id: "a", item: loc("x.txt"), name: "again.txt", refocus: true });
    expect(getState().focus?.seq).toBe(seq);
  });
});

describe("tabs and panes", () => {
  it("shows only the clicked tab, or adds it with Ctrl", () => {
    dispatch({ type: "tab.click", id: "b", mods: { ...none, ctrl: true } });
    expect(getState().tabs.tabs.map((t) => t.shown)).toEqual([true, true]);
    dispatch({ type: "tab.click", id: "b", mods: none });
    expect(getState().tabs.tabs.map((t) => t.shown)).toEqual([false, true]);
    expect(getState().tabs.currentId).toBe("b");
  });

  it("moves a dragged tab to where the other one is", () => {
    dispatch({ type: "tab.dragOver", id: "a", over: "b" });
    expect(tabIds()).toEqual(["b", "a"]);
  });

  it("builds the tab menu, whose items act on the clicked tab", () => {
    dispatch({ type: "tab.context", id: "b", at: { x: 1, y: 1 } });
    const close = getState().popup?.items[0];
    expect(close?.text).toBe("閉じる(_C)");
    dispatch({ type: "menu.select", item: close!, mods: none });
    expect(tabIds()).toEqual(["a"]);
  });

  it("makes the pressed pane current, and keeps the dragged widths", () => {
    setState({ tabs: { tabs: [tab("a"), tab("b")], currentId: "a" } });
    dispatch({ type: "pane.widths", widths: { a: 0.7, b: 0.3 } });
    dispatch({ type: "pane.press", id: "b" });
    expect(getState().tabs.currentId).toBe("b");
    expect(getState().paneWidths).toEqual({ a: 0.7, b: 0.3 });
    dispatch({ type: "pane.arrange" });
    expect(getState().paneWidths).toBeNull();
  });

  it("notes the address bar being edited, and asks for the list when it is left", () => {
    dispatch({ type: "address.editing", id: "a", on: true });
    expect(modeIn(getState())).toEqual({ kind: "edit", paneId: "a", field: "address" });
    dispatch({ type: "address.cancel", id: "a" });
    expect(getState().focus).toMatchObject({ paneId: "a", target: "list" });
    dispatch({ type: "address.editing", id: "a", on: false });
    expect(modeIn(getState()).kind).toBe("idle");
  });
});

describe("Tab.Undo / Tab.Redo", () => {
  it("brings back a closed tab with Ctrl+Alt+Z and closes it again with Ctrl+Alt+Y", () => {
    useConfig.setState({
      keyForm: [
        { modifier: "C", key: "W", item: { command: "Current.Close" } },
        { modifier: "CA", key: "Z", item: { command: "Tab.Undo" } },
        { modifier: "CA", key: "Y", item: { command: "Tab.Redo" } },
      ],
    });
    setState({ tabHistory: EMPTY_TAB_HISTORY, mru: [] });
    const stop = subscribe();
    startTabHistory();
    try {
      keyDown(key("w", { ctrlKey: true }));
      expect(tabIds()).toEqual(["b"]);
      expect(getState().mru).toEqual(["C:\\a"]);

      expect(keyDown(key("z", { ctrlKey: true, altKey: true }))).toBe(true);
      expect(tabIds()).toEqual(["a", "b"]);
      expect(getState().tabs.currentId).toBe("a");
      expect(getState().panes.a).toBeDefined();
      expect(getState().mru).toEqual([]);
      expect(getState().message).toBe("タブの表示を元に戻しました");

      keyDown(key("y", { ctrlKey: true, altKey: true }));
      expect(tabIds()).toEqual(["b"]);
      expect(getState().tabHistory.redo).toEqual([]);
      expect(getState().tabHistory.undo).toHaveLength(1);
    } finally {
      stop();
    }
  });
});
