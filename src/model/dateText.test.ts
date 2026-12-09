import { describe, expect, it } from "vitest";
import {
  DEFAULT_DATE_FORMATS,
  dateEdit,
  expandDateTemplate,
  formatDate,
  normalizeDateFormats,
  shiftDate,
  type DateEdit,
  type TextFieldState,
} from "./dateText";

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d);
const ymd = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];

describe("formatDate", () => {
  it("replaces the tokens and keeps everything else", () => {
    const d = day(2026, 3, 5);
    expect(formatDate(d, "yyMMdd")).toBe("260305");
    expect(formatDate(d, "yyyyMMdd")).toBe("20260305");
    expect(formatDate(d, "yyyy.MM")).toBe("2026.03");
    expect(formatDate(d, "yyyy-MM-dd")).toBe("2026-03-05");
    expect(formatDate(d, "yyyy年M月d日")).toBe("2026年3月5日");
    expect(formatDate(day(2026, 12, 9), "M/d")).toBe("12/9");
  });
});

describe("expandDateTemplate", () => {
  it("formats only what is in braces", () => {
    const d = day(2026, 12, 9);
    expect(expandDateTemplate("{yyMMdd}_", d)).toBe("261209_");
    expect(expandDateTemplate("{yyyy.MM}/dd", d)).toBe("2026.12/dd");
    expect(expandDateTemplate("work", d)).toBe("work");
    expect(expandDateTemplate("", d)).toBe("");
  });
});

describe("shiftDate", () => {
  it("moves by days when the format has a day", () => {
    expect(ymd(shiftDate(day(2026, 12, 31), "yyMMdd", 1))).toEqual([2027, 1, 1]);
    expect(ymd(shiftDate(day(2026, 3, 1), "yyyy-MM-dd", -1))).toEqual([2026, 2, 28]);
  });
  it("moves by months without a day, keeping the day within the month", () => {
    expect(ymd(shiftDate(day(2026, 1, 31), "yyyy.MM", 1))).toEqual([2026, 2, 28]);
    expect(ymd(shiftDate(day(2026, 1, 15), "yyyy.MM", -1))).toEqual([2025, 12, 15]);
  });
  it("moves by years when there is neither", () => {
    expect(ymd(shiftDate(day(2024, 2, 29), "yyyy", 1))).toEqual([2025, 2, 28]);
  });
});

describe("normalizeDateFormats", () => {
  it("keeps non-empty strings", () => {
    expect(normalizeDateFormats(["yyMMdd", "", 3, "yyyy"])).toEqual(["yyMMdd", "yyyy"]);
  });
  it("falls back to the defaults", () => {
    expect(normalizeDateFormats(undefined)).toEqual(DEFAULT_DATE_FORMATS);
    expect(normalizeDateFormats(["  "])).toEqual(DEFAULT_DATE_FORMATS);
    expect(normalizeDateFormats("yyMMdd")).toEqual(DEFAULT_DATE_FORMATS);
  });
});

describe("dateEdit", () => {
  const today = day(2026, 12, 9);
  const formats = DEFAULT_DATE_FORMATS;
  const field = (value: string, selStart = value.length, selEnd = selStart, id = 1): TextFieldState => ({
    id,
    value,
    selStart,
    selEnd,
  });
  /** The field after `e` is applied. */
  const apply = (f: TextFieldState, e: DateEdit): TextFieldState => {
    const value = f.value.slice(0, e.start) + e.text + f.value.slice(e.end);
    const caret = e.start + e.text.length;
    return { ...f, value, selStart: caret, selEnd: caret };
  };

  it("puts today's date at the caret, in the first format", () => {
    const e = dateEdit(null, field("ab", 1), "insert", today, formats)!;
    expect(apply(field("ab", 1), e).value).toBe("a261209b");
  });

  it("replaces the selection", () => {
    const f = field("新しいフォルダー", 0, 8);
    expect(apply(f, dateEdit(null, f, "insert", today, formats)!).value).toBe("261209");
  });

  it("cycles the formats while the date is right before the caret", () => {
    let f = field("x_");
    let e = dateEdit(null, f, "insert", today, formats)!;
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) {
      f = apply(f, e);
      seen.push(f.value);
      e = dateEdit(e.last, f, "insert", today, formats)!;
    }
    expect(seen).toEqual(["x_261209", "x_20261209", "x_2026.12", "x_2026-12-09", "x_261209"]);
  });

  it("puts a new date once something else was typed", () => {
    let f = field("");
    const e = dateEdit(null, f, "insert", today, formats)!;
    f = apply(f, e);
    f = field(f.value + "_");
    expect(apply(f, dateEdit(e.last, f, "insert", today, formats)!).value).toBe("261209_261209");
  });

  it("does not take the date of another field", () => {
    const f = field("");
    const e = dateEdit(null, f, "insert", today, formats)!;
    const other = field("261209", 6, 6, 2);
    expect(apply(other, dateEdit(e.last, other, "insert", today, formats)!).value).toBe("261209261209");
  });

  it("shifts the date put in last, in its format", () => {
    let f = field("");
    let e = dateEdit(null, f, "insert", today, formats)!;
    f = apply(f, e);
    e = dateEdit(e.last, f, "next", today, formats)!;
    f = apply(f, e);
    expect(f.value).toBe("261210");
    e = dateEdit(e.last, f, "prev", today, formats)!;
    f = apply(f, e);
    e = dateEdit(e.last, f, "prev", today, formats)!;
    f = apply(f, e);
    expect(f.value).toBe("261208");
    // The next format keeps the shifted date.
    e = dateEdit(e.last, f, "insert", today, formats)!;
    expect(apply(f, e).value).toBe("20261208");
  });

  it("shifts a month format by months", () => {
    let f = field("");
    let e = dateEdit(null, f, "insert", today, ["yyyy.MM"])!;
    f = apply(f, e);
    e = dateEdit(e.last, f, "next", today, ["yyyy.MM"])!;
    expect(apply(f, e).value).toBe("2027.01");
  });

  it("does nothing to shift without a date put in last", () => {
    expect(dateEdit(null, field("261209"), "next", today, formats)).toBeNull();
    const f = field("");
    const e = dateEdit(null, f, "insert", today, formats)!;
    const moved = { ...apply(f, e), selStart: 0, selEnd: 0 };
    expect(dateEdit(e.last, moved, "prev", today, formats)).toBeNull();
  });
});
