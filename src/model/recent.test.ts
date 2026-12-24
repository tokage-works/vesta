import { expect, it } from "vitest";
import { recent } from "./recent";

it("forgets what was noted longest ago", () => {
  const r = recent(2);
  r.note("a");
  r.note("b");
  r.note("a"); // the newest again
  r.note("c");
  expect(["a", "b", "c"].map(r.has)).toEqual([true, false, true]);
});
