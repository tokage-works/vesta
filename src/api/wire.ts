// The compact form `list_folder` answers with, and how it becomes a `Listing`.
// Mirror of src-tauri/src/listing/wire.rs. Change both together.

import type { Entry, FolderInfo, Listing, SyncState } from "./types";

/** `[name, flags, size, modified, created, accessed, attributes, type, location?]` */
export type WireEntry = [
  name: string,
  flags: number,
  size: number | null,
  modified: number | null,
  created: number | null,
  accessed: number | null,
  attributes: number | null,
  type: number,
  location?: string,
];

export interface WireListing {
  folder: FolderInfo;
  /** Type names; entries point into this. */
  types: string[];
  entries: WireEntry[];
  elapsedMs: number;
}

const FOLDER = 1;
const LINK = 2;
const HIDDEN = 4;
const SYSTEM = 8;
const SYNC: (SyncState | null)[] = [null, "pinned", "available", "onlineOnly"];

export function decodeListing(w: WireListing): Listing {
  // An entry without a location is `<fsPath>\<name>` (no doubled backslash under a drive root).
  const base = (w.folder.fsPath ?? "").replace(/\\+$/, "") + "\\";
  const entries = w.entries.map(
    ([name, flags, size, modified, created, accessed, attributes, type, location]): Entry => ({
      name,
      location: location ?? base + name,
      isFolder: (flags & FOLDER) !== 0,
      isLink: (flags & LINK) !== 0,
      size,
      modified,
      created,
      accessed,
      attributes,
      typeName: w.types[type] ?? "",
      hidden: (flags & HIDDEN) !== 0,
      system: (flags & SYSTEM) !== 0,
      syncState: SYNC[(flags >> 4) & 3],
    }),
  );
  return { folder: w.folder, entries, elapsedMs: w.elapsedMs };
}
