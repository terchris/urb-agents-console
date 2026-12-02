import { expect, test } from "bun:test";
import { laneSpan } from "./task-view";
import type { TaskLane } from "./store";

const lane = (over: Partial<TaskLane> = {}): TaskLane => ({
  task: "a".repeat(24), from: "ops-dev", to: "imac", openedAt: "2026-09-28T06:00:00.000Z",
  closedAt: null, state: "working", replyAts: [], ...over,
});

const DOMAIN_START = Date.parse("2026-09-28T00:00:00Z");
const DOMAIN_END = Date.parse("2026-09-29T00:00:00Z"); // a 24h window

test("a task opened and closed inside the window spans exactly that fraction", () => {
  const s = laneSpan(lane({ openedAt: "2026-09-28T06:00:00.000Z", closedAt: "2026-09-28T18:00:00.000Z" }), DOMAIN_START, DOMAIN_END);
  expect(s.leftPct).toBeCloseTo(25, 5); // 6h into a 24h window
  expect(s.widthPct).toBeCloseTo(50, 5); // 12h long
  expect(s.closed).toBe(true);
});

test("a task opened before the window is clipped at the left edge, not widened for", () => {
  const s = laneSpan(lane({ openedAt: "2026-09-27T00:00:00.000Z", closedAt: "2026-09-28T06:00:00.000Z" }), DOMAIN_START, DOMAIN_END);
  expect(s.leftPct).toBe(0);
  expect(s.widthPct).toBeCloseTo(25, 5);
});

test("a still-open task extends to the domain's end, not to its own last event", () => {
  const s = laneSpan(lane({ openedAt: "2026-09-28T18:00:00.000Z", closedAt: null }), DOMAIN_START, DOMAIN_END);
  expect(s.closed).toBe(false);
  expect(s.leftPct).toBeCloseTo(75, 5);
  expect(s.widthPct).toBeCloseTo(25, 5); // to "now" (the domain's end), not frozen at open time
});

test("a near-instant task still gets a visible minimum width", () => {
  const s = laneSpan(lane({ openedAt: "2026-09-28T12:00:00.000Z", closedAt: "2026-09-28T12:00:00.000Z" }), DOMAIN_START, DOMAIN_END);
  expect(s.widthPct).toBeGreaterThanOrEqual(1.5);
});

test("stuck is only true for an open task waiting on input or auth, never a closed one", () => {
  expect(laneSpan(lane({ state: "input-required", closedAt: null }), DOMAIN_START, DOMAIN_END).stuck).toBe(true);
  expect(laneSpan(lane({ state: "auth-required", closedAt: null }), DOMAIN_START, DOMAIN_END).stuck).toBe(true);
  expect(laneSpan(lane({ state: "working", closedAt: null }), DOMAIN_START, DOMAIN_END).stuck).toBe(false);
  expect(laneSpan(lane({ state: "input-required", closedAt: "2026-09-28T12:00:00.000Z" }), DOMAIN_START, DOMAIN_END).stuck).toBe(false);
});

test("reply ticks sit at their own time on the full domain, not relative to the bar", () => {
  const s = laneSpan(lane({
    openedAt: "2026-09-28T06:00:00.000Z", closedAt: "2026-09-28T18:00:00.000Z",
    replyAts: ["2026-09-28T12:00:00.000Z"],
  }), DOMAIN_START, DOMAIN_END);
  expect(s.tickPcts).toEqual([50]); // noon is exactly halfway through the 24h domain
});

test("a reply before the lane's own opened time (a data oddity) still maps to a real position, never negative", () => {
  const s = laneSpan(lane({ openedAt: "2026-09-28T06:00:00.000Z", replyAts: ["2026-09-28T00:00:00.000Z"] }), DOMAIN_START, DOMAIN_END);
  expect(s.tickPcts[0]).toBeGreaterThanOrEqual(0);
});
