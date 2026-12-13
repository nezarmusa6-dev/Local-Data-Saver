import { describe, expect, it } from "vitest";
import { dropExpired, parseDays, timeLeft, type Todo } from "./components/TodoPage";

const DAY = 86400000;

describe("to-do days", () => {
  it("accepts any positive number of days, blank = forever", () => {
    expect(parseDays("3")).toEqual({ ok: true, ms: 3 * DAY });
    expect(parseDays("0,5")).toEqual({ ok: true, ms: DAY / 2 });
    expect(parseDays("365")).toEqual({ ok: true, ms: 365 * DAY });
    expect(parseDays("  ")).toEqual({ ok: true, ms: null });
    expect(parseDays("0").ok).toBe(false);
    expect(parseDays("-2").ok).toBe(false);
    expect(parseDays("abc").ok).toBe(false);
  });

  it("drops expired tasks and keeps unlimited ones", () => {
    const t = (id: string, expires: number | null): Todo => ({ id, text: id, done: false, created: 0, expires });
    const kept = dropExpired([t("old", 100), t("new", 5000), t("forever", null)], 1000);
    expect(kept.map((x) => x.id)).toEqual(["new", "forever"]);
  });

  it("shows time left", () => {
    expect(timeLeft(5 * DAY, 0)).toBe("5 days left");
    expect(timeLeft(3 * 3600000, 0)).toBe("3 h left");
    expect(timeLeft(20 * 60000, 0)).toBe("20 min left");
  });
});
