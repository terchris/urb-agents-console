// Time on the page: one display zone (TZ_DISPLAY, default Europe/Oslo), and the buckets the rhythm
// view counts events into, aligned to that zone's clock (whole hours, 00/06/12/18, midnights).
import type { Window } from "./api";

export const ZONE = process.env.TZ_DISPLAY ?? "Europe/Oslo";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The zone's offset from UTC at `t`, in ms (Oslo: +1 h in winter, +2 h in summer). */
export function offsetMs(t: number, zone = ZONE): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
    .formatToParts(new Date(t)).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * HOUR + Number(m[3]) * 60_000) : 0;
}

// The three fixed windows: a bucket size and count chosen so the histogram reads well.
// "all" has no fixed size — bucketsFor derives one from how far back the earliest event goes.
const FIXED_BUCKETS: Record<"24h" | "7d" | "30d", { size: number; count: number }> = {
  "24h": { size: HOUR, count: 24 },
  "7d": { size: 6 * HOUR, count: 28 },
  "30d": { size: DAY, count: 30 },
};

/** For "all": daily buckets up to 35 days, then weekly up to 180, then monthly — so the histogram
 *  never grows past roughly a hundred columns however far back the bus goes. */
function allBucketSize(spanMs: number): number {
  if (spanMs <= 35 * DAY) return DAY;
  if (spanMs <= 180 * DAY) return 7 * DAY;
  return 30 * DAY;
}

/** The word for one bucket of this size, for the rhythm view's prose ("per day", "per month"). */
export function unitLabel(sizeMs: number): string {
  if (sizeMs === HOUR) return "hour";
  if (sizeMs === 6 * HOUR) return "6-hour block";
  if (sizeMs === DAY) return "day";
  if (sizeMs === 7 * DAY) return "week";
  return "month"; // 30*DAY, the only other size allBucketSize can choose
}

/** The same sizes, as the API's compact bucket-size codes. */
export function bucketCode(sizeMs: number): "1h" | "6h" | "1d" | "7d" | "30d" {
  if (sizeMs === HOUR) return "1h";
  if (sizeMs === 6 * HOUR) return "6h";
  if (sizeMs === DAY) return "1d";
  if (sizeMs === 7 * DAY) return "7d";
  return "30d";
}

/**
 * The buckets for a window ending now: fixed-size slots, the last one holding `now`, their edges
 * on the zone's clock. The size is fixed per bucket, so across a daylight-saving change a day
 * bucket runs an hour off local midnight until the next one; that is accepted, and it is only the
 * edges. For "all", `since` (the earliest event still stored) decides both the bucket size
 * (`allBucketSize`) and how many buckets are needed to reach it.
 */
export function bucketsFor(window: Window, now: number, opts: { since?: Date; zone?: string } = {}): { size: number; starts: number[] } {
  const zone = opts.zone ?? ZONE;
  const off = offsetMs(now, zone);
  const { size, count } = window === "all"
    ? ((): { size: number; count: number } => {
        const span = Math.max(0, now - (opts.since ?? new Date(now)).getTime());
        const size = allBucketSize(span);
        return { size, count: Math.max(1, Math.ceil(span / size) + 1) };
      })()
    : FIXED_BUCKETS[window];
  const last = Math.floor((now + off) / size) * size - off; // the start of the bucket holding now
  return { size, starts: Array.from({ length: count }, (_, i) => last - (count - 1 - i) * size) };
}
