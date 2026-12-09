import { describe, expect, it } from "vitest";

import { defaultsDialog, initialSelection } from "./chrome";

describe("initialSelection", () => {
  it("selects a new file's name without its extension", () => {
    expect(initialSelection("newFile", "新しいテキスト ドキュメント.txt")).toEqual([0, 14]);
    expect(initialSelection("newFile", "Makefile")).toBeUndefined();
  });

  it("puts the caret after a new folder's name from the option, and selects the default whole", () => {
    expect(initialSelection("newFolder", "261209_")).toEqual([7, 7]);
    expect(initialSelection("newFolder", "新しいフォルダー")).toBeUndefined();
  });

  it("selects everything elsewhere", () => {
    expect(initialSelection("pattern", "*")).toBeUndefined();
  });
});

describe("defaultsDialog", () => {
  it("lists the items, those without a place not to be checked", () => {
    const vm = defaultsDialog([
      { id: "a", file: "menu.xml", label: "ツール › 比べる...", placeable: true },
      { id: "b", file: "menu.xml", label: "表示 › 小", placeable: false },
    ]);
    expect(vm.kind === "checklist" && vm.rows).toEqual([
      { name: "ツール › 比べる...", sub: "menu.xml", windowStart: false, disabled: false },
      {
        name: "表示 › 小",
        sub: "menu.xml・足す場所が決まらないので、手で足してください",
        windowStart: false,
        disabled: true,
      },
    ]);
  });

  it("says so when nothing is missing", () => {
    const vm = defaultsDialog([]);
    expect(vm.kind === "checklist" && vm.label).toMatch(/無い項目はありません/);
  });
});
