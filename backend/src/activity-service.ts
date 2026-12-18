import type { components } from '../../shared/src/types/openapi.js';
import { CoreError, digest, type ActivityKey, type CoreStore } from './core-store.js';

type Schemas = components['schemas'];
type Activity = Schemas['Activity'];

type Filters = {
  scope?: string; roomId?: string; from?: string; to?: string; cursor?: string;
  limit?: number; category?: string; severity?: string; q?: string;
};
type Position = { filter: string; day: number; until: number; after?: ActivityKey };

const dayMilliseconds = 86_400_000;
function iso(timestamp: number) { return new Date(timestamp).toISOString(); }

export function activityItem(activity: Activity) {
  const day = activity.occurredAt.slice(0, 10);
  return {
    ...activity, PK: `SCOPE#${activity.scope}#DAY#${day}`,
    SK: `TS#${activity.occurredAt}#EVENT#${activity.eventId}`,
    ...(activity.roomId ? { GSI1PK: `SCOPE#${activity.scope}#ROOM#${activity.roomId}#DAY#${day}` } : {}),
  };
}

function cursorOf(cursor: string | undefined, filter: string): Position | undefined {
  if (cursor === undefined) return;
  try {
    if (!/^[A-Za-z0-9_-]{1,8192}$/.test(cursor)) throw new Error();
    const result = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as Position;
    if (result.filter !== filter || !Number.isSafeInteger(result.day) || !Number.isSafeInteger(result.until)
      || Math.abs(result.day) > 100_000_000 || Math.abs(result.until) >= 8.64e15) throw new Error();
    return result;
  } catch {
    throw new CoreError(400, 'INVALID_CURSOR', 'Con trỏ không khớp bộ lọc.');
  }
}

export async function listActivity(
  store: Pick<CoreStore, 'activity'>, filters: Filters, alerts: boolean, now: Date,
): Promise<Schemas['ActivityPage']> {
  const { scope = 'OPERATING', roomId, from, to, cursor, category, severity, q } = filters;
  if (!/^(OPERATING|DEMO:[A-Za-z0-9_-]{1,256})$/.test(scope)) {
    throw new CoreError(404, 'NOT_FOUND', 'Không tìm thấy phạm vi hoạt động.');
  }
  if (roomId && (Buffer.byteLength(roomId) > 256 || /[#\x00-\x1f]/u.test(roomId))) {
    throw new CoreError(404, 'NOT_FOUND', 'Không tìm thấy phòng.');
  }
  const filter = digest([scope, roomId, from, to, category, severity, q, alerts]);
  const position = cursorOf(cursor, filter);
  const until = position?.until ?? (to ? Date.parse(to) : now.getTime());
  const first = from ? Date.parse(from) : Math.floor((until - 1) / dayMilliseconds) * dayMilliseconds;
  if (!Number.isFinite(first) || !Number.isFinite(until) || first >= until) {
    throw new CoreError(400, 'INVALID_TIME_RANGE', 'Khoảng thời gian không hợp lệ.');
  }
  const firstDay = Math.floor(first / dayMilliseconds);
  const lastDay = Math.floor((until - 1) / dayMilliseconds);
  let day = position?.day ?? lastDay;
  let after = position?.after;
  const items: Activity[] = [];
  const limit = Math.min(filters.limit ?? 25, 100);
  const search = q?.trim().toLowerCase();
  for (let count = 0; count < 8 && day >= firstDay && items.length < limit; count++) {
    const dayStart = day * dayMilliseconds;
    const date = iso(dayStart).slice(0, 10);
    const dayPartition = `SCOPE#${scope}#DAY#${date}`;
    const roomPartition = roomId ? `SCOPE#${scope}#ROOM#${roomId}#DAY#${date}` : undefined;
    if (day > lastDay || (after && (after.PK !== dayPartition || after.GSI1PK !== roomPartition
      && roomPartition !== undefined || typeof after.SK !== 'string'))) {
      throw new CoreError(400, 'INVALID_CURSOR', 'Con trỏ nằm ngoài khoảng truy vấn.');
    }
    const page = await store.activity<Activity>(
      roomPartition ?? dayPartition, iso(Math.max(first, dayStart)),
      iso(Math.min(until, dayStart + dayMilliseconds)), roomId !== undefined, limit - items.length, after,
    );
    for (const item of page.items) {
      if (!item.message || (alerts && item.severity === 'INFO') || (severity && item.severity !== severity)
        || (category && item.category !== category) || (search && !item.message.toLowerCase().includes(search))) continue;
      const { eventId, scope, roomId, occurredAt, category: kind, severity: level, message, correlationId } = item;
      items.push({ eventId, scope, roomId, occurredAt, category: kind, severity: level, message, correlationId });
    }
    after = page.after;
    if (!after) day--;
  }
  return { items, nextCursor: day >= firstDay
    ? Buffer.from(JSON.stringify({ filter, day, until, after })).toString('base64url') : null };
}
