// Today's date typed into a text field (Text.Date and friends) and into the name of a new folder.
// Spec: docs/spec/commands.md「入力欄」, docs/spec/fileops.md (Current.NewFolder)

export const DEFAULT_DATE_FORMATS = ["yyMMdd", "yyyyMMdd", "yyyy.MM", "yyyy-MM-dd"];

const TOKEN = /yyyy|yy|MM|M|dd|d/g;
const pad2 = (n: number) => String(n).padStart(2, "0");

/** `date` written as `fmt`: yyyy, yy, MM, M, dd, d are replaced; every other character stays. */
export function formatDate(date: Date, fmt: string): string {
  return fmt.replace(TOKEN, (t) => {
    switch (t) {
      case "yyyy":
        return String(date.getFullYear());
      case "yy":
        return pad2(date.getFullYear() % 100);
      case "MM":
        return pad2(date.getMonth() + 1);
      case "M":
        return String(date.getMonth() + 1);
      case "dd":
        return pad2(date.getDate());
      default:
        return String(date.getDate());
    }
  });
}

/** `template` with each `{fmt}` replaced by `date` written as `fmt` (`{yyMMdd}_` → `261209_`). */
export function expandDateTemplate(template: string, date: Date): string {
  return template.replace(/\{([^{}]*)\}/g, (_m, fmt: string) => formatDate(date, fmt));
}

/**
 * `date` moved by `step` in the smallest unit `fmt` shows: days when it has `d`, else months
 * when it has `M`, else years. A month step keeps the day where it can (31 Jan + 1 → 28/29 Feb).
 */
export function shiftDate(date: Date, fmt: string, step: number): Date {
  const y = date.getFullYear();
  const m = date.getMonth();
  const d = date.getDate();
  if (fmt.includes("d")) return new Date(y, m, d + step);
  const months = fmt.includes("M") ? step : step * 12;
  const last = new Date(y, m + months + 1, 0).getDate();
  return new Date(y, m + months, Math.min(d, last));
}

/** The formats from config.json: strings that are not empty; the defaults when none are left. */
export function normalizeDateFormats(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw.filter((f): f is string => typeof f === "string" && f.trim() !== "") : [];
  return list.length ? list : [...DEFAULT_DATE_FORMATS];
}

/** A text field as the date commands see it. `id` tells one field from another. */
export interface TextFieldState {
  id: number;
  value: string;
  selStart: number;
  selEnd: number;
}

/** A text field the date commands can change: replaces [start, end) with `text` and puts the caret after it. */
export interface TextField extends TextFieldState {
  replace(start: number, end: number, text: string): void;
}

/** The date put in last, to change it again while it is still right before the caret. */
export interface LastDate {
  fieldId: number;
  /** Where it starts in the field. */
  start: number;
  text: string;
  formatIndex: number;
  date: Date;
}

export type DateAction = "insert" | "next" | "prev";

export interface DateEdit {
  start: number;
  end: number;
  text: string;
  last: LastDate;
}

/** Whether `last` is still in `field`, unchanged, with the caret right after it. */
function stillThere(last: LastDate | null, f: TextFieldState): last is LastDate {
  if (!last || last.fieldId !== f.id || f.selStart !== f.selEnd) return false;
  const end = last.start + last.text.length;
  return f.selStart === end && f.value.slice(last.start, end) === last.text;
}

/**
 * What a date command does to `field`. "insert": today's date in place of the selection, or,
 * right after the date put in last, that date in the next format. "next" / "prev": the date put
 * in last moved by one step. Null when there is nothing to do.
 */
export function dateEdit(
  last: LastDate | null,
  field: TextFieldState,
  action: DateAction,
  today: Date,
  formats: string[],
): DateEdit | null {
  if (!formats.length) return null;
  const again = stillThere(last, field);
  let formatIndex: number;
  let date: Date;
  if (action === "insert") {
    formatIndex = again ? (last.formatIndex + 1) % formats.length : 0;
    date = again ? last.date : today;
  } else {
    if (!again) return null;
    formatIndex = last.formatIndex % formats.length;
    date = shiftDate(last.date, formats[formatIndex], action === "next" ? 1 : -1);
  }
  const text = formatDate(date, formats[formatIndex]);
  const start = again ? last.start : Math.min(field.selStart, field.selEnd);
  const end = again ? last.start + last.text.length : Math.max(field.selStart, field.selEnd);
  return { start, end, text, last: { fieldId: field.id, start, text, formatIndex, date } };
}
