// The date commands of text fields (Text.Date...): the date put in last, and the edit made to the
// field. Spec: docs/spec/commands.md「入力欄」

import { dateEdit, type DateAction, type LastDate, type TextField } from "../model/dateText";
import { getState } from "./store";

let last: LastDate | null = null;

/** Whether `action` would change `field` (Text.Date.Next / Prev need a date put in just before). */
export function canEditDate(field: TextField, action: DateAction): boolean {
  return dateEdit(last, field, action, new Date(), getState().options.DateFormats) !== null;
}

/** Puts today's date in `field`, or changes the one put in last (format, day). */
export function editDate(field: TextField, action: DateAction) {
  const e = dateEdit(last, field, action, new Date(), getState().options.DateFormats);
  if (!e) return;
  field.replace(e.start, e.end, e.text);
  last = e.last;
}
