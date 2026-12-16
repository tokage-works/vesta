// Mirror of src-tauri/src/types.rs. Change both together.

import type { UiConfig } from "../config/types";

/** The app's version, and whether its updates come from the developer's Dropbox folder. */
export interface AppInfo {
  version: string;
  devFeed: boolean;
}

/** A link of the About dialog; its address is fixed in src-tauri/src/links.rs. */
export type AboutLink = "site" | "github" | "x" | "booth";

export interface FolderInfo {
  /** File system path, Shell parsing name (`::{GUID}`, `\\server`) or `DESKTOP` (namespace root). */
  location: string;
  displayName: string;
  fsPath: string | null;
  parent: string | null;
  syncRoot: boolean;
  /** Path of the cloud sync root the folder is in (the root itself included), else null. */
  syncRootPath: string | null;
}

/** A tab of an Explorer window (Explorer.Import). Every tab of one window has the same `hwnd`. */
export interface ExplorerTab {
  hwnd: number;
  folder: FolderInfo;
}

/** An Explorer tab to close: closed only while that window still shows `location`. */
export interface ExplorerTarget {
  hwnd: number;
  location: string;
}

export type SyncState = "pinned" | "available" | "onlineOnly";

export interface Entry {
  name: string;
  location: string;
  isFolder: boolean;
  isLink: boolean;
  size: number | null;
  /** Unix milliseconds. */
  modified: number | null;
  /** Unix milliseconds. */
  created: number | null;
  /** Unix milliseconds. */
  accessed: number | null;
  /** FILE_ATTRIBUTE_* flags; null when unknown (virtual items). */
  attributes: number | null;
  typeName: string;
  hidden: boolean;
  system: boolean;
  syncState: SyncState | null;
}

/** A folder's items. The backend sends them in a compact form, decoded in `./wire.ts`. */
export interface Listing {
  folder: FolderInfo;
  entries: Entry[];
  elapsedMs: number;
}

/** For a file, `parent` is the folder it is in (null when that cannot be had). */
export type Resolved =
  { kind: "folder"; folder: FolderInfo } | { kind: "file"; location: string; parent: FolderInfo | null };

export interface DiskFree {
  label: string;
  free: number;
  total: number;
}

export interface Modifiers {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
}

export type FileOp =
  | { kind: "copy"; sources: string[]; dest: string }
  | { kind: "move"; sources: string[]; dest: string }
  | { kind: "link"; sources: string[]; dest: string }
  | { kind: "duplicate"; sources: string[] }
  | { kind: "recycle"; paths: string[] }
  | { kind: "delete"; paths: string[] }
  | { kind: "rename"; path: string; newName: string }
  | { kind: "newFolder"; parent: string; name: string }
  | { kind: "newFile"; parent: string; name: string };

export interface OpResult {
  created: string[];
  undoable: boolean;
  /** The user cancelled, or some items were skipped. */
  aborted: boolean;
  /** At least one item was processed. */
  done: boolean;
  /** Some items replaced, or merged into, items of the same name; those are not in the undo history. */
  replaced: boolean;
}

export interface ClipFiles {
  paths: string[];
  cut: boolean;
}

/** Where the window is (physical pixels, the restored rectangle even while maximized). docs/spec/ui.md */
export interface WindowPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
}

/** A default item the user's usr/*.xml lack (`config::Addition`, src-tauri/src/config/additions.rs). */
export interface Addition {
  /** `<file>|<item>`, to choose it with. */
  id: string;
  file: string;
  label: string;
  /** False when there is no place to put it: it can only be added by hand. */
  placeable: boolean;
}

export interface AddResult {
  added: number;
  /** Files that could not be written, with why. */
  failed: string[];
}

/** Mirror of `config::UiConfigResponse` (src-tauri/src/config/mod.rs). */
export interface UiConfigResponse {
  config: UiConfig;
  /** The files that fell back to the built-in ones, and why. */
  warnings: string[];
  usrDir: string;
}
