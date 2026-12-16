// What the window's frame draws: which bars, the menu bar, the open popup and dialog, the frame
// around a drop target.

import type { Addition } from "../api/types";
import type { MenuItem } from "../config/types";
import { buildLabel } from "../model/buildTime";
import { importChoices } from "../model/explorerImport";
import { menuBarIndex, type PopupRequest } from "../state/popup";
import { DEFAULT_FOLDER_NAME } from "../model/fileOps";
import type { Dialog, DialogKind, Frame } from "../state/store";
import { itemLabel, type ItemLabel } from "./items";
import { presenter } from "./view";

export interface AppVM {
  menuBar: boolean;
  toolBar: boolean;
  linkBar: boolean;
  statusBar: boolean;
  /** Text size in px; every text height follows it (base.css). */
  fontSize: number;
}

export const appView = presenter(
  (s) => {
    const o = s.app.options;
    return [o.MenuVisible, o.ToolVisible, o.LinkVisible, o.StatusVisible, o.FontSize] as const;
  },
  (menuBar, toolBar, linkBar, statusBar, fontSize): AppVM => ({ menuBar, toolBar, linkBar, statusBar, fontSize }),
);

export interface MenuBarVM {
  items: ItemLabel[];
  /** Index of the item whose menu is open, or -1. */
  open: number;
  /** Index of the item highlighted for the keyboard (after Alt alone), or -1. */
  hot: number;
}

/** Index of the menu bar item that owns the popup, or -1. */
export function openBarItem(popup: Pick<PopupRequest, "owner"> | null): number {
  return menuBarIndex(popup?.owner);
}

export const menuBarView = presenter(
  (s) => [s.config.menu, openBarItem(s.app.popup), s.app.menuBarHot] as const,
  (menu: MenuItem[], open, hot): MenuBarVM => ({ items: menu.map(itemLabel), open, hot: hot ?? -1 }),
);

/** The open popup menu as it was asked for, or null. */
export const popupView = presenter(
  (s) => [s.app.popup] as const,
  (popup): PopupRequest | null => popup,
);

export interface ChecklistRowVM {
  name: string;
  /** A second, smaller line ("" for none). */
  sub: string;
  /** A line above the row: the first row of the next Explorer window. */
  windowStart: boolean;
  /** Cannot be checked. */
  disabled: boolean;
}

export type DialogVM =
  | {
      kind: "about";
      title: string;
      version: string;
      /** `ビルド 0AB3C · e35b2d1` (model/buildTime.ts). */ build: string;
    }
  | {
      /** Rows to check, then OK: Explorer.Import, and the default items the settings files lack. */
      kind: "checklist";
      title: string;
      /** The text above the list. */
      label: string;
      /** Checked at first, unless disabled. */
      rows: ChecklistRowVM[];
    }
  | {
      kind: "text";
      title: string;
      label: string;
      initial: string;
      /** Range selected at first, as [start, end); undefined selects everything. */
      selection?: [number, number];
      /** Earlier inputs to pick from, newest first. */
      history: string[];
    };

const TEXT_DIALOGS: Record<
  Exclude<Dialog["kind"], "about" | "explorer" | "defaults">,
  { title: string; label: string }
> = {
  location: { title: "開く", label: "開く場所:" },
  goLocation: { title: "場所を指定", label: "移動する場所:" },
  newFile: { title: "新規作成", label: "ファイル名:" },
  newFolder: { title: "新しいフォルダー", label: "フォルダー名:" },
  newFolderName: {
    title: "新しいフォルダーの名前",
    label: "名前（{yyMMdd} が今日の日付になる。空なら「新しいフォルダー」）:",
  },
  pattern: { title: "パターンを指定して選択", label: "パターン (; 区切り):" },
};

export const dialogView = presenter(
  (s) => [s.app.dialog, s.app.appVersion, s.app.tabs.tabs] as const,
  (dialog, version, tabs): DialogVM | null => {
    if (!dialog) return null;
    if (dialog.kind === "about") {
      const build = buildLabel({ time: __BUILD_TIME__, commit: __BUILD_COMMIT__, dirty: __BUILD_DIRTY__ });
      return { kind: "about", title: "バージョン情報", version, build };
    }
    if (dialog.kind === "explorer") {
      const { rows, duplicates } = importChoices(
        dialog.explorer ?? [],
        tabs.map((t) => t.location),
      );
      const dups = duplicates > 0 ? `（重複フォルダ ${duplicates} 件）` : "";
      return {
        kind: "checklist",
        title: "Explorer の取り込み",
        label:
          rows.length > 0
            ? `取り込むフォルダ${dups}。取り込んだ Explorer のタブは閉じます:`
            : `新しく取り込むフォルダはありません${dups}。OK で重複の Explorer のタブを閉じます`,
        rows: rows.map((r) => ({ name: r.name, sub: r.path ?? "", windowStart: r.windowStart, disabled: false })),
      };
    }
    if (dialog.kind === "defaults") return defaultsDialog(dialog.additions ?? []);
    const initial = dialog.initial ?? "";
    return {
      kind: "text",
      ...TEXT_DIALOGS[dialog.kind],
      initial,
      selection: initialSelection(dialog.kind, initial),
      history: dialog.history ?? [],
    };
  },
);

/** The default items the settings files lack (docs/spec/config.md「既定の設定に増えた項目」). */
export function defaultsDialog(additions: Addition[]): DialogVM {
  return {
    kind: "checklist",
    title: "既定の設定に増えた項目",
    label:
      additions.length > 0
        ? "既定の設定ファイルにあって、手元の設定ファイル（usr）に無い項目です。チェックした項目を足します（元のファイルは .bak に残します）:"
        : "既定の設定ファイルにあって、手元の設定ファイル（usr）に無い項目はありません",
    rows: additions.map((a) => ({
      name: a.label,
      sub: a.placeable ? a.file : `${a.file}・足す場所が決まらないので、手で足してください`,
      windowStart: false,
      disabled: !a.placeable,
    })),
  };
}

/**
 * What a text dialog selects at first. A new file's name is selected without its extension, ready
 * to be typed over. A new folder's name set by the NewFolderName option (`261209_`) gets the caret
 * at its end, to type the rest; the default name is selected whole.
 */
export function initialSelection(kind: DialogKind, initial: string): [number, number] | undefined {
  if (kind === "newFile") {
    const dot = initial.lastIndexOf(".");
    return dot > 0 ? [0, dot] : undefined;
  }
  if (kind === "newFolder" && initial !== DEFAULT_FOLDER_NAME) return [initial.length, initial.length];
  return undefined;
}

/** The frame around what a drag is over, or null. */
export const dropFrameView = presenter(
  (s) => [s.app.dropFrame] as const,
  (frame): Frame | null => frame,
);
