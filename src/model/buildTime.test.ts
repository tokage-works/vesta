import { describe, expect, it } from "vitest";
import { buildCode, buildLabel } from "./buildTime";

describe("buildCode", () => {
  it("counts minutes from 2026-01-01 UTC in base 36, 5 upper-case digits", () => {
    expect(buildCode("2026-01-01T00:00:00Z")).toBe("00000");
    expect(buildCode("2026-01-01T00:59:59Z")).toBe("0001N"); // 59 minutes
    expect(buildCode("2026-01-01T01:00:00Z")).toBe("0001O"); // 60
    expect(buildCode("2026-12-16T03:00:00Z")).toBe((349 * 1440 + 180).toString(36).toUpperCase().padStart(5, "0"));
  });

  it("sorts like the times it stands for", () => {
    const times = ["2026-02-01T00:00:00Z", "2026-11-30T23:59:00Z", "2027-06-01T12:00:00Z", "2040-01-01T00:00:00Z"];
    const codes = times.map(buildCode);
    expect([...codes].sort()).toEqual(codes);
  });

  it("is empty for something that is not a date, or a time before 2026", () => {
    expect(buildCode("")).toBe("");
    expect(buildCode("x")).toBe("");
    expect(buildCode("2025-12-31T23:59:00Z")).toBe("");
  });

  it("has a build time defined at build", () => {
    expect(buildCode(__BUILD_TIME__)).toMatch(/^[0-9A-Z]{5}$/);
  });
});

describe("buildLabel", () => {
  const time = "2026-01-01T01:00:00Z";

  it("shows the code and the commit", () => {
    expect(buildLabel({ time, commit: "e35b2d1", dirty: false })).toBe("ビルド 0001O · e35b2d1");
  });

  it("says when the build had uncommitted changes", () => {
    expect(buildLabel({ time, commit: "e35b2d1", dirty: true })).toBe("ビルド 0001O · e35b2d1（未コミットの変更あり）");
  });

  it("leaves out what is not known", () => {
    expect(buildLabel({ time, commit: "", dirty: true })).toBe("ビルド 0001O");
    expect(buildLabel({ time: "", commit: "e35b2d1", dirty: false })).toBe("ビルド e35b2d1");
    expect(buildLabel({ time: "", commit: "", dirty: false })).toBe("");
  });
});
