import { expect, test } from "bun:test";
import { bucketCode, bucketsFor, offsetMs, unitLabel } from "./time";

test("Oslo is UTC+2 in summer and UTC+1 in winter", () => {
  expect(offsetMs(Date.parse("2026-07-01T12:00:00Z"), "Europe/Oslo")).toBe(2 * 3_600_000);
  expect(offsetMs(Date.parse("2026-01-01T12:00:00Z"), "Europe/Oslo")).toBe(3_600_000);
  expect(offsetMs(Date.parse("2026-01-01T12:00:00Z"), "UTC")).toBe(0);
});

test("the last bucket holds now, and the edges sit on the zone's clock", () => {
  const now = Date.parse("2026-09-28T19:47:00Z"); // 21:47 in Oslo
  const h = bucketsFor("24h", now, { zone: "Europe/Oslo" });
  expect(h.starts).toHaveLength(24);
  expect(new Date(h.starts[23]!).toISOString()).toBe("2026-09-28T19:00:00.000Z");
  const six = bucketsFor("7d", now, { zone: "Europe/Oslo" });
  expect(six.starts).toHaveLength(28);
  expect(new Date(six.starts[27]!).toISOString()).toBe("2026-09-28T16:00:00.000Z"); // 18:00 Oslo
  const day = bucketsFor("30d", now, { zone: "Europe/Oslo" });
  expect(new Date(day.starts[29]!).toISOString()).toBe("2026-09-27T22:00:00.000Z"); // Oslo midnight
  for (const b of [h, six, day]) expect(now - b.starts[b.starts.length - 1]!).toBeLessThan(b.size);
});

test("'all' picks daily, weekly or monthly buckets from how far back `since` goes", () => {
  const now = Date.parse("2026-09-28T19:47:00Z");
  const since = (daysAgo: number) => new Date(now - daysAgo * 86_400_000);
  const ten = bucketsFor("all", now, { since: since(10), zone: "Europe/Oslo" });
  expect(ten.size).toBe(86_400_000); // within 35 days: daily
  expect(ten.starts.length).toBeGreaterThanOrEqual(10);
  const ninety = bucketsFor("all", now, { since: since(90), zone: "Europe/Oslo" });
  expect(ninety.size).toBe(7 * 86_400_000); // within 180 days: weekly
  const year = bucketsFor("all", now, { since: since(400), zone: "Europe/Oslo" });
  expect(year.size).toBe(30 * 86_400_000); // beyond 180 days: monthly
  expect(year.starts.length).toBeLessThan(20); // never balloons into hundreds of columns
  // the last bucket always holds now, same invariant as the fixed windows
  for (const b of [ten, ninety, year]) expect(now - b.starts[b.starts.length - 1]!).toBeLessThan(b.size);
});

test("unitLabel and bucketCode name every size allBucketSize and FIXED_BUCKETS can produce", () => {
  expect(unitLabel(3_600_000)).toBe("hour");
  expect(unitLabel(6 * 3_600_000)).toBe("6-hour block");
  expect(unitLabel(86_400_000)).toBe("day");
  expect(unitLabel(7 * 86_400_000)).toBe("week");
  expect(unitLabel(30 * 86_400_000)).toBe("month");
  expect(bucketCode(3_600_000)).toBe("1h");
  expect(bucketCode(6 * 3_600_000)).toBe("6h");
  expect(bucketCode(86_400_000)).toBe("1d");
  expect(bucketCode(7 * 86_400_000)).toBe("7d");
  expect(bucketCode(30 * 86_400_000)).toBe("30d");
});
