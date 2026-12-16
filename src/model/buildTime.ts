// The build shown in the About dialog. Spec: docs/spec/ui.md「バージョン情報」

/** Minute 0 of the build code: 2026-01-01 00:00 UTC. */
const EPOCH_MS = Date.UTC(2026, 0, 1);

/**
 * The build time as a code: minutes since 2026-01-01 UTC in base 36, upper case, 5 digits (about
 * 115 years). Codes sort like the times they stand for. "" when `iso` is not a date or is before
 * 2026.
 */
export function buildCode(iso: string): string {
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms) || ms < EPOCH_MS) return "";
  return Math.floor((ms - EPOCH_MS) / 60_000)
    .toString(36)
    .toUpperCase()
    .padStart(5, "0");
}

/** What was embedded at build (vite.config.ts). */
export interface BuildInfo {
  /** ISO time. */
  time: string;
  /** Short commit hash; "" when git could not tell. */
  commit: string;
  /** The build had changes not committed. */
  dirty: boolean;
}

/** `ビルド 0AB3C · e35b2d1`, with a note when the build had uncommitted changes. */
export function buildLabel(info: BuildInfo): string {
  const parts = [buildCode(info.time), info.commit].filter((s) => s !== "");
  if (!parts.length) return "";
  return `ビルド ${parts.join(" · ")}${info.commit && info.dirty ? "（未コミットの変更あり）" : ""}`;
}
