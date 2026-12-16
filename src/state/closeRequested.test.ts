import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));
vi.mock("../api/backend", () => ({
  backend: { exitApp: vi.fn(async () => {}), confirm: vi.fn(async () => false) },
}));
vi.mock("./session", () => ({
  flushState: vi.fn(async () => {}),
  restoreSession: vi.fn(),
  saveSessionSoon: vi.fn(),
  sessionRestored: vi.fn(),
}));

import { backend } from "../api/backend";
import { flushState } from "./session";
import { CLOSE_FALLBACK_MS, closeRequested } from "./startup";
import { getState, setState } from "./store";

describe("closing the window", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(backend.exitApp).mockClear();
    vi.mocked(flushState).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("saves, and ends the app itself only if the window is still there later", async () => {
    const event = { preventDefault: vi.fn() };
    await closeRequested(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(flushState).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(CLOSE_FALLBACK_MS - 1);
    expect(backend.exitApp).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(backend.exitApp).toHaveBeenCalledTimes(1);
  });

  it("stays open, without saving or ending, when a running operation is not to be stopped", async () => {
    const gate = getState().gate;
    setState({ gate: { ...gate, running: true } });
    try {
      const event = { preventDefault: vi.fn() };
      await closeRequested(event);
      expect(event.preventDefault).toHaveBeenCalled();
      expect(flushState).not.toHaveBeenCalled();
      vi.advanceTimersByTime(CLOSE_FALLBACK_MS * 2);
      expect(backend.exitApp).not.toHaveBeenCalled();
    } finally {
      setState({ gate });
    }
  });
});
