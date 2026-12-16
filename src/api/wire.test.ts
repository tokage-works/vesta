import { describe, expect, it } from "vitest";
import type { FolderInfo } from "./types";
import { decodeListing, type WireListing } from "./wire";

const folder = (fsPath: string | null): FolderInfo => ({
  location: fsPath ?? "::{X}",
  displayName: "x",
  fsPath,
  parent: null,
  syncRoot: false,
  syncRootPath: null,
});

describe("decodeListing", () => {
  it("rebuilds entries, their locations and type names", () => {
    const w: WireListing = {
      folder: folder("C:\\a"),
      types: ["テキスト", "フォルダー"],
      entries: [
        ["x.txt", 0, 5, 1, null, 3, 32, 0],
        ["sub", 1 | 4 | (3 << 4), null, 1, 2, 3, 0x12, 1],
        ["s.lnk", 2 | 8 | (1 << 4), 9, null, null, null, null, 0, "C:\\b\\s.lnk"],
      ],
      elapsedMs: 7,
    };
    const l = decodeListing(w);
    expect(l.elapsedMs).toBe(7);
    expect(l.folder).toBe(w.folder);
    expect(l.entries[0]).toEqual({
      name: "x.txt",
      location: "C:\\a\\x.txt",
      isFolder: false,
      isLink: false,
      size: 5,
      modified: 1,
      created: null,
      accessed: 3,
      attributes: 32,
      typeName: "テキスト",
      hidden: false,
      system: false,
      syncState: null,
    });
    expect(l.entries[1]).toMatchObject({
      location: "C:\\a\\sub",
      isFolder: true,
      hidden: true,
      system: false,
      syncState: "onlineOnly",
      typeName: "フォルダー",
    });
    expect(l.entries[2]).toMatchObject({
      location: "C:\\b\\s.lnk",
      isLink: true,
      system: true,
      syncState: "pinned",
    });
  });

  it("does not double the backslash under a drive root", () => {
    const l = decodeListing({
      folder: folder("C:\\"),
      types: ["t"],
      entries: [["x", 0, 0, 0, 0, 0, 0, 0]],
      elapsedMs: 0,
    });
    expect(l.entries[0].location).toBe("C:\\x");
  });

  it("takes every location as sent in a virtual folder", () => {
    const l = decodeListing({
      folder: folder(null),
      types: [""],
      entries: [["ローカル ディスク (C:)", 1, null, null, null, null, null, 0, "C:\\"]],
      elapsedMs: 0,
    });
    expect(l.entries[0]).toMatchObject({ location: "C:\\", typeName: "", isFolder: true });
  });
});
