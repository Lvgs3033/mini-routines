import { describe, expect, it } from "vitest";
import { nextRun } from "../src/schedule/nextRun.js";

describe("nextRun", () => {
  it("daily 09:00 London, later the same day", () => {
    const after = new Date("2026-01-14T07:30:00Z");
    expect(nextRun({ kind: "daily", time: "09:00", timeZone: "Europe/London" }, after).toISOString()).toBe(
      "2026-01-14T09:00:00.000Z",
    );
  });

  it("daily rolls to tomorrow once today's time has passed", () => {
    const after = new Date("2026-01-14T09:00:00Z");
    expect(nextRun({ kind: "daily", time: "09:00", timeZone: "Europe/London" }, after).toISOString()).toBe(
      "2026-01-15T09:00:00.000Z",
    );
  });

  it("weekly skips to the next allowed day", () => {
    const friday = new Date("2026-01-16T10:00:00Z");
    const next = nextRun({ kind: "weekly", days: [1], time: "09:00", timeZone: "Europe/London" }, friday);
    expect(next.toISOString()).toBe("2026-01-19T09:00:00.000Z");
  });

  it("interval adds minutes", () => {
    const after = new Date("2026-01-14T07:30:00Z");
    expect(nextRun({ kind: "interval", everyMinutes: 30, timeZone: "Europe/London" }, after).toISOString()).toBe(
      "2026-01-14T08:00:00.000Z",
    );
  });

  const london = { kind: "daily", time: "09:00", timeZone: "Europe/London" } as const;
  const next = (s: Parameters<typeof nextRun>[0], after: string) => nextRun(s, new Date(after)).toISOString();

  it("keeps 9am local through summer time", () => {
    expect(next(london, "2026-07-01T00:00:00Z")).toBe("2026-07-01T08:00:00.000Z");
  });

  it("keeps 9am local across the autumn clock change", () => {
    expect(next(london, "2026-10-24T09:00:00Z")).toBe("2026-10-25T09:00:00.000Z");
  });

  it("uses the local calendar day, not the UTC day", () => {
    const tokyo = { kind: "weekly" as const, days: [1], time: "08:00", timeZone: "Asia/Tokyo" };
    expect(next(tokyo, "2026-01-18T00:00:00Z")).toBe("2026-01-18T23:00:00.000Z"); // Monday 08:00 JST
  });

  it("handles skipped and repeated local times", () => {
    const at = { ...london, time: "01:30" };
    expect(next(at, "2026-03-29T00:00:00Z")).toBe("2026-03-29T01:30:00.000Z");
    expect(next(at, "2026-10-25T00:00:00Z")).toBe("2026-10-25T00:30:00.000Z");
    expect(next(at, "2026-10-25T00:30:00Z")).toBe("2026-10-26T01:30:00.000Z");
  });
});
