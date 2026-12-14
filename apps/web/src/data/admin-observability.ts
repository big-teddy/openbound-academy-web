/** Only operational aggregates and public source metadata cross this boundary. */
export const OPERATION_COUNT_KEYS = [
  "publishedCourses", "connectedLessons", "originalLectureCount", "universities", "officialSources",
  "registeredChannels", "monitoringChannels", "candidates", "expiredCandidates", "syncRuns",
  "profiles", "activeProfiles", "enrollments", "progressRows", "savedCourses", "notes", "bookmarks",
] as const;
export type OperationCounts = Record<(typeof OPERATION_COUNT_KEYS)[number], number>;
export type OperationalChannel = {
  channelId: string; connectorKey: string; name: string; institution: string; sourceKey: string;
  channelUrl: string; evidenceUrl: string; authorityState: string; sourceState: string; contentScope: string;
  monitoringEnabled: boolean; ingestionEnabled: boolean; autoPublish: boolean;
  linkedCourses: number; candidates: number; expiredCandidates: number; playlists: number; videos: number;
  historicalRuns: number; lastSuccessfulRunAt: string | null;
};
export type OperationalCourse = { slug: string; title: string; institution: string; sourceKey: string; connectedLessons: number; originalLectureCount: number };
export type OperationalSource = { sourceKey: string; name: string; institution: string; providerKind: string; linkedCourses: number };
export type OperationalRun = { id: number; channelId: string | null; sourceKey: string; status: string; scope: string; startedAt: string; finishedAt: string | null; discovered: number; changed: number; held: number; unavailable: number };
export type AdminObservabilitySnapshot = {
  schemaVersion: 1; snapshotAt: string; counts: OperationCounts;
  channels: OperationalChannel[]; sources: OperationalSource[]; courses: OperationalCourse[]; runs: OperationalRun[];
};
export type AdminObservabilityResult =
  | { status: "ready"; snapshot: AdminObservabilitySnapshot }
  | { status: "unavailable"; code: "setup_required" | "storage_unavailable" | "forbidden" | "capacity_limit" };

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_snapshot");
  return value as Record<string, unknown>;
};
const text = (value: unknown, max = 500): string => {
  if (typeof value !== "string" || value.length > max || !value.trim()) throw new Error("invalid_snapshot");
  return value;
};
const count = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("invalid_snapshot");
  return value;
};
const flag = (value: unknown): boolean => {
  if (typeof value !== "boolean") throw new Error("invalid_snapshot");
  return value;
};
const time = (value: unknown): string => {
  const result = text(value, 64);
  const parts = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.exec(result);
  if (!parts || !Number.isFinite(Date.parse(result)) ||
      new Date(parts[1]).toISOString().slice(0, 10) !== parts[1]) throw new Error("invalid_snapshot");
  return result;
};
const nullableTime = (value: unknown) => value === null ? null : time(value);
const url = (value: unknown): string => {
  const result = text(value, 2000);
  const parsed = new URL(result);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("invalid_snapshot");
  return result;
};
function rows<T>(value: unknown, limit: number, parse: (row: Record<string, unknown>) => T): T[] {
  if (!Array.isArray(value) || value.length > limit) throw new Error("invalid_snapshot");
  return value.map((item) => parse(record(item)));
}

/** Whitelists fields: RPC extras, payloads, error text and learner identities are never forwarded. */
export function parseAdminObservabilitySnapshot(value: unknown): AdminObservabilitySnapshot | null {
  try {
    const input = record(value);
    if (input.schemaVersion !== 1) return null;
    const rawCounts = record(input.counts);
    const counts = Object.fromEntries(OPERATION_COUNT_KEYS.map((key) => [key, count(rawCounts[key])])) as OperationCounts;
    const channels = rows(input.channels, 500, (r): OperationalChannel => {
      const channelId = text(r.channelId);
      if (!/^UC[A-Za-z0-9_-]{22}$/.test(channelId) || r.connectorKey !== `youtube:${channelId}`) throw new Error("invalid_snapshot");
      const channelUrl = url(r.channelUrl);
      if (channelUrl !== `https://www.youtube.com/channel/${channelId}`) throw new Error("invalid_snapshot");
      return { channelId, connectorKey: text(r.connectorKey), name: text(r.name), institution: text(r.institution), sourceKey: text(r.sourceKey), channelUrl, evidenceUrl: url(r.evidenceUrl), authorityState: text(r.authorityState), sourceState: text(r.sourceState), contentScope: text(r.contentScope, 2000), monitoringEnabled: flag(r.monitoringEnabled), ingestionEnabled: flag(r.ingestionEnabled), autoPublish: flag(r.autoPublish), linkedCourses: count(r.linkedCourses), candidates: count(r.candidates), expiredCandidates: count(r.expiredCandidates), playlists: count(r.playlists), videos: count(r.videos), historicalRuns: count(r.historicalRuns), lastSuccessfulRunAt: nullableTime(r.lastSuccessfulRunAt) };
    });
    const sources = rows(input.sources, 1000, (r): OperationalSource => ({ sourceKey: text(r.sourceKey), name: text(r.name), institution: text(r.institution), providerKind: text(r.providerKind), linkedCourses: count(r.linkedCourses) }));
    const courses = rows(input.courses, 1000, (r): OperationalCourse => {
      const slug = text(r.slug);
      if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error("invalid_snapshot");
      return { slug, title: text(r.title), institution: text(r.institution), sourceKey: text(r.sourceKey), connectedLessons: count(r.connectedLessons), originalLectureCount: count(r.originalLectureCount) };
    });
    const runs = rows(input.runs, 100, (r): OperationalRun => ({ id: count(r.id), channelId: r.channelId === null ? null : text(r.channelId), sourceKey: text(r.sourceKey), status: text(r.status), scope: text(r.scope), startedAt: time(r.startedAt), finishedAt: nullableTime(r.finishedAt), discovered: count(r.discovered), changed: count(r.changed), held: count(r.held), unavailable: count(r.unavailable) }));
    if (new Set(channels.map((r) => r.channelId)).size !== channels.length || channels.length !== counts.registeredChannels
      || new Set(courses.map((r) => r.slug)).size !== courses.length || new Set(sources.map((r) => r.sourceKey)).size !== sources.length
      || new Set(runs.map((r) => r.id)).size !== runs.length
      || runs.some((r) => r.channelId !== null && !/^UC[A-Za-z0-9_-]{22}$/.test(r.channelId))
      || courses.length !== counts.publishedCourses || sources.length !== counts.officialSources
      || courses.reduce((sum, r) => sum + r.connectedLessons, 0) !== counts.connectedLessons
      || courses.reduce((sum, r) => sum + r.originalLectureCount, 0) !== counts.originalLectureCount
      || sources.reduce((sum, r) => sum + r.linkedCourses, 0) !== counts.publishedCourses
      || channels.filter((r) => r.monitoringEnabled).length !== counts.monitoringChannels
      || counts.expiredCandidates > counts.candidates || counts.activeProfiles > counts.profiles || runs.length > counts.syncRuns
      || channels.some((r) => r.expiredCandidates > r.candidates || r.playlists + r.videos > r.candidates)) return null;
    // The SQL groups course and candidate counts by official source, not by
    // university or channel. A valid global sum can still conceal misattribution.
    const sourceTotals = new Map(sources.map((source) => [source.sourceKey, source.linkedCourses]));
    const coursesBySource = new Map<string, number>();
    for (const course of courses) {
      if (!sourceTotals.has(course.sourceKey)) return null;
      coursesBySource.set(course.sourceKey, (coursesBySource.get(course.sourceKey) ?? 0) + 1);
    }
    for (const [key, linked] of sourceTotals) {
      if ((coursesBySource.get(key) ?? 0) !== linked) return null;
    }
    const seen = new Map<string, OperationalChannel>();
    let candidates = 0, expired = 0, historicalRuns = 0;
    for (const channel of channels) {
      if (sourceTotals.get(channel.sourceKey) !== channel.linkedCourses) return null;
      historicalRuns += channel.historicalRuns;
      const sameSource = seen.get(channel.sourceKey);
      if (sameSource) {
        if (sameSource.candidates !== channel.candidates || sameSource.expiredCandidates !== channel.expiredCandidates ||
          sameSource.playlists !== channel.playlists || sameSource.videos !== channel.videos) return null;
      } else {
        seen.set(channel.sourceKey, channel);
        candidates += channel.candidates;
        expired += channel.expiredCandidates;
      }
    }
    // Some sources have no connector and historical runs can predate a connector.
    if (candidates > counts.candidates || expired > counts.expiredCandidates ||
      candidates - expired > counts.candidates - counts.expiredCandidates || historicalRuns > counts.syncRuns) return null;
    return { schemaVersion: 1, snapshotAt: time(input.snapshotAt), counts, channels, sources, courses, runs };
  } catch { return null; }
}

export function channelMonitoringLabel(channel: OperationalChannel) {
  if (channel.authorityState !== "approved" || channel.sourceState !== "approved") return "승인 확인 필요";
  if (!channel.monitoringEnabled) return "감시 중지";
  return channel.ingestionEnabled ? "감시·수집 활성" : "감시만 활성";
}
// Candidates belong to an official source. Multiple channels may share one,
// and a source may have no registered connector at all.
export function refreshCandidateScope({ channels, counts }: AdminObservabilitySnapshot) {
  const sources = new Map(channels.map((row) => [row.sourceKey, row.expiredCandidates]));
  let linked = 0;
  for (const count of sources.values()) linked += count;
  return { linked, outside: counts.expiredCandidates - linked, shared: sources.size < channels.length };
}
export function filterOperationalChannels(channels: OperationalChannel[], query: string, state: string) {
  const term = query.trim().toLocaleLowerCase("ko");
  return channels.filter((r) => [r.name, r.institution, r.sourceKey, r.channelId].some((value) => value.toLocaleLowerCase("ko").includes(term))
    && (state === "monitoring" ? r.monitoringEnabled : state === "paused" ? !r.monitoringEnabled : state === "expired" ? r.expiredCandidates > 0 : true));
}
export function operationPage(raw: string | null, total: number, size = 25) {
  const max = Math.max(1, Math.ceil(total / size));
  const value = raw && /^\d{1,6}$/.test(raw) ? Number(raw) : 1;
  return Math.min(max, Math.max(1, value));
}

export const RUN_PERIODS = { all: "최근 기록", today: "집계 당일", "7d": "7일", "30d": "30일" } as const;
export type RunPeriod = keyof typeof RUN_PERIODS;

// PostgreSQL timestamps in the same millisecond still have an ordering.
export function compareOperationTimes(a: string, b: string) {
  const diff = Date.parse(a) - Date.parse(b);
  if (diff) return diff;
  const micros = (value: string) => Number((/\.(\d+)/.exec(value)?.[1] ?? "").padEnd(6, "0").slice(3, 6));
  return micros(a) - micros(b);
}

function completedAttempts({ channels, runs, snapshotAt }: AdminObservabilitySnapshot, channelId: string) {
  const registered = new Map(channels.map((channel) => [channel.channelId, channel.sourceKey]));
  return runs.flatMap((run) => {
    if (!run.channelId || (channelId && run.channelId !== channelId) || registered.get(run.channelId) !== run.sourceKey
      || (run.scope !== "incremental" && run.scope !== "full_audit")
      || (run.status !== "failed" && run.status !== "succeeded") || !run.finishedAt) return [];
    const start = Date.parse(run.startedAt);
    return compareOperationTimes(run.startedAt, run.finishedAt) <= 0 && compareOperationTimes(run.finishedAt, snapshotAt) <= 0 ? [{ run, start, key: `${run.channelId}:${run.scope}` }] : [];
  }).sort((a, b) => compareOperationTimes(b.run.startedAt, a.run.startedAt) || b.run.id - a.run.id);
}

/** KST calendar days through the snapshot, not through the operator's wall clock.
 * Counts attempts, not distinct videos. A retry never erases a prior attempt. */
export function collectionActivity(snapshot: AdminObservabilitySnapshot, period: RunPeriod, channelId = "") {
  const cutoff = Date.parse(snapshot.snapshotAt);
  const day = 86_400_000;
  const kst = 9 * 3_600_000;
  const days = { all: 0, today: 1, "7d": 7, "30d": 30 }[period];
  const since = days ? Math.floor((cutoff + kst) / day) * day - kst - (days - 1) * day : -Infinity;
  const partial = snapshot.counts.syncRuns > snapshot.runs.length &&
    snapshot.runs.every((run) => Date.parse(run.startedAt) >= since);
  const inWindow = snapshot.runs.filter((run) => (!channelId || run.channelId === channelId) &&
    Date.parse(run.startedAt) >= since && compareOperationTimes(run.startedAt, snapshot.snapshotAt) <= 0);
  const completed = completedAttempts(snapshot, channelId).filter(({ start }) => start >= since).map(({ run }) => run);
  const ids = new Set(completed.map((run) => run.id));
  const groups = {
    completed,
    failed: completed.filter((run) => run.status === "failed"),
    changed: completed.filter((run) => run.changed > 0),
    held: completed.filter((run) => run.held > 0),
    unavailable: completed.filter((run) => run.unavailable > 0),
    excluded: inWindow.filter((run) => !ids.has(run.id)),
  };
  return { groups, partial, since, succeeded: completed.length - groups.failed.length };
}

/** An older, overlapping attempt finishing later is not evidence of a successful retry. */
export function summarizeOperationalRunAttention(snapshot: AdminObservabilitySnapshot, channelId = "") {
  const attempts = completedAttempts(snapshot, channelId);

  const latest = new Map<string, { run: OperationalRun; consecutiveFailures: number; reachedSuccess: boolean }>();
  for (const { run, key } of attempts) {
    const group = latest.get(key);
    if (!group) latest.set(key, { run, consecutiveFailures: Number(run.status === "failed"), reachedSuccess: run.status === "succeeded" });
    else if (run.status === "succeeded") group.reachedSuccess = true;
    else if (!group.reachedSuccess) group.consecutiveFailures++;
  }
  return {
    checkedGroups: latest.size,
    failures: [...latest.values()].filter((entry) => entry.consecutiveFailures > 0)
      .map(({ run, consecutiveFailures }) => ({ run, consecutiveFailures })),
  };
}

/** Exports exactly the filtered inventory, never private payloads. */
export function makeOperationalChannelCsv(channels: OperationalChannel[], snapshotAt: string) {
  // RPC timestamps include an offset. Convert the clock to UTC without dropping
  // sub-millisecond precision used to order near-simultaneous observations.
  const utc = (value: string) => new Date(value).toISOString().slice(0, 19) +
    (/\.\d+/.exec(value)?.[0] ?? "") + "Z";
  const cell = (value: string | number) => {
    const input = String(value);
    const safe = /^[\s\u0000-\u001f]*[=+\-@]|^[\t\r\n]/.test(input) ? `'${input}` : input;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const rows = [["채널", "대학", "채널 ID", "원본 URL", "감시 상태", "연결 과정", "수집 후보", "갱신 필요 후보", "최근 수집 성공 UTC", "집계 UTC", "공식 출처 키"],
    ...channels.map((r) => [r.name, r.institution, r.channelId, r.channelUrl, channelMonitoringLabel(r), r.linkedCourses, r.candidates, r.expiredCandidates, r.lastSuccessfulRunAt ? utc(r.lastSuccessfulRunAt) : "", utc(snapshotAt), r.sourceKey])];
  return "\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n");
}
