// Remaining time of a session segment, shared by every screen.
//
// Usage-metered segments ('router_uptime') consume time only while the device
// is logged in to the Hotspot. The relay reports RouterOS' counter every ~30 s
// (network_uptime_seconds, network_online, network_usage_seen_at); between two
// reports the countdown is extrapolated while online, capped so a stalled
// report never makes it run on its own. Legacy segments ('wall_clock') count
// down to scheduled_end as before.

export interface TimedSegment {
  metering?: string | null
  allotted_minutes?: number | null
  network_uptime_seconds?: number | null
  network_online?: boolean | null
  network_usage_seen_at?: Date | string | null
  started_at?: Date | string | null
  scheduled_end?: Date | string | null
}

// Two heartbeats plus margin.
export const MAX_EXTRAPOLATION_SECONDS = 90

const toMs = (value: Date | string | null | undefined) =>
  value == null ? NaN : (value instanceof Date ? value.getTime() : Date.parse(value))

export function isUsageMetered(segment: TimedSegment): boolean {
  return segment.metering === "router_uptime"
}

/** True while paid time is actually running. */
export function isSegmentRunning(segment: TimedSegment): boolean {
  return isUsageMetered(segment) ? segment.network_online === true : true
}

export function segmentTotalSeconds(segment: TimedSegment): number {
  if (isUsageMetered(segment)) return Math.max(0, (segment.allotted_minutes ?? 0) * 60)
  const total = (toMs(segment.scheduled_end) - toMs(segment.started_at)) / 1000
  return Number.isFinite(total) ? Math.max(0, total) : 0
}

export function segmentUsedSeconds(segment: TimedSegment, nowMs = Date.now()): number {
  if (!isUsageMetered(segment)) {
    return Math.max(0, segmentTotalSeconds(segment) - segmentRemainingSeconds(segment, nowMs))
  }
  let used = Math.max(0, segment.network_uptime_seconds ?? 0)
  if (segment.network_online === true) {
    const seenMs = toMs(segment.network_usage_seen_at)
    if (Number.isFinite(seenMs)) {
      used += Math.min(MAX_EXTRAPOLATION_SECONDS, Math.max(0, (nowMs - seenMs) / 1000))
    }
  }
  return Math.min(used, segmentTotalSeconds(segment))
}

export function segmentRemainingSeconds(segment: TimedSegment, nowMs = Date.now()): number {
  if (isUsageMetered(segment)) {
    return Math.max(0, Math.floor(segmentTotalSeconds(segment) - segmentUsedSeconds(segment, nowMs)))
  }
  const end = toMs(segment.scheduled_end)
  return Number.isFinite(end) ? Math.max(0, Math.floor((end - nowMs) / 1000)) : 0
}

export function formatHms(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
}
