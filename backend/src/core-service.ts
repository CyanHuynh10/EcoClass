import { randomUUID } from 'node:crypto';
import type { components } from '../../shared/src/types/openapi.js';
import { CoreError, digest, revisionConflict, type CoreStore, type Key, type Table, type Write } from './core-store.js';
import { hasOverlappingOccurrences, hasValidScheduleWindow, schedulesOverlap } from './schedule-overlap.js';

type Schemas = components['schemas'];
type Classroom = Schemas['Classroom'];
type Device = Schemas['Device'];
type Schedule = Schemas['Schedule'];
type ScheduleWrite = Schemas['ScheduleWrite'];
type RecordOf<T> = Key & { payload: T; revision: number; retired: boolean; effectiveAt: string };
type Revisioned = { revision: number };
type Store = Pick<CoreStore, keyof CoreStore>;
type Cursor = { after?: string; roomAfter?: string; room?: string };
type Filters = { scope?: string; cursor?: string; limit?: number };
type Replay<T> = { key: Key; inputHash: string; response?: T };

const operating = 'OPERATING';
const attempts = 5;

function missing() {
  return new CoreError(404, 'NOT_FOUND', 'Không tìm thấy tài nguyên trong phạm vi yêu cầu.');
}

function keyPart(id: string): string {
  if (Buffer.byteLength(id) > 256 || /[#\x00-\x1f]/u.test(id)) throw missing();
  return id;
}

function scopeOf(scope = operating): string {
  if (scope !== operating) throw missing();
  return scope;
}

function nameOf(name: string): string {
  const normalized = name.trim();
  if (!normalized) throw new CoreError(422, 'INVALID_NAME', 'Tên không được để trống.');
  return normalized;
}

function current(pk: string, prefix: string, id: string): Key {
  return { PK: pk, SK: `${prefix}${keyPart(id)}#CURRENT` };
}

function nextPage(filter: string, cursor?: Cursor): string | null {
  return cursor ? Buffer.from(JSON.stringify({ filter, ...cursor })).toString('base64url') : null;
}

function cursorOf(filter: string, token?: string): Cursor {
  if (token === undefined) return {};
  try {
    if (!/^[A-Za-z0-9_-]{1,4096}$/.test(token)) throw new Error();
    const { filter: stored, after, room, roomAfter } = JSON.parse(Buffer.from(token, 'base64url').toString());
    if (stored !== filter || [after, room, roomAfter].some((value) =>
      value !== undefined && (typeof value !== 'string' || Buffer.byteLength(value) > 1024))) throw new Error();
    return { after, room, roomAfter };
  } catch {
    throw new CoreError(400, 'INVALID_CURSOR', 'Con trỏ không khớp bộ lọc.');
  }
}

export class CoreService {
  constructor(
    private readonly store: Store,
    private readonly environment: string,
    private readonly clock = () => new Date(),
  ) {}

  private classrooms(scope = operating) {
    return `ENV#${this.environment}#SCOPE#${scope}`;
  }

  private roomKey(roomId: string, scope = operating) {
    return current(this.classrooms(scope), 'ROOM#', roomId);
  }

  private devicePartition(roomId: string, scope = operating) {
    return `${this.classrooms(scope)}#ROOM#${keyPart(roomId)}`;
  }

  private schedulePartition(roomId: string, scope = operating) {
    return `SCOPE#${scope}#ROOM#${keyPart(roomId)}`;
  }

  private async record<T>(table: Table, key: Key): Promise<RecordOf<T>> {
    const record = await this.store.get<RecordOf<T>>(table, key);
    if (!record) throw missing();
    return record;
  }

  private async activeRoom(roomId: string) {
    const room = await this.record<Classroom>('Classrooms', this.roomKey(roomId));
    if (!room.payload.active) throw new CoreError(409, 'ROOM_INACTIVE', 'Phòng học không hoạt động.');
  }

  private version<T extends Revisioned>(table: Table, key: Key, payload: T, retired: boolean, previous?: number) {
    const row = { ...key, payload, retired, revision: payload.revision, effectiveAt: this.clock().toISOString() };
    const historyKey = key.SK!.replace(/#CURRENT$/, `#REV#${payload.revision}`);
    return [
      this.store.newItem(table, { ...row, SK: historyKey, isCurrent: false }),
      this.store.replace(table, { ...row, isCurrent: true }, 'revision', previous),
    ];
  }

  private async replay<T>(actor: string, operation: string, key: string, input: unknown): Promise<Replay<T>> {
    const inputHash = digest(input);
    const workKey = { PK: `SCOPE#${operating}#WORK#IDEMPOTENCY#${digest([actor, operation, key])}` };
    const record = await this.store.get<{ inputHash: string; response: T }>('WorkItems', workKey);
    if (record && record.inputHash !== inputHash) {
      throw new CoreError(409, 'IDEMPOTENCY_CONFLICT', 'Khóa đã được dùng với dữ liệu khác.');
    }
    return { key: workKey, inputHash, response: record?.response };
  }

  private saveReplay<T>(replay: Replay<T>, response: T): Write {
    return this.store.newItem('WorkItems', {
      ...replay.key, kind: 'IDEMPOTENCY', inputHash: replay.inputHash, response,
      effectiveAt: this.clock().toISOString(),
    });
  }

  private async page<T>(table: Table, pk: string, prefix: string, filters: Filters) {
    const limit = Math.min(filters.limit ?? 25, 100);
    const filter = digest([table, pk]);
    const cursor = cursorOf(filter, filters.cursor);
    const items: T[] = [];
    let after = cursor.after;
    // Giới hạn số lượt đọc cho mỗi request, kể cả khi phần lớn dòng là lịch sử.
    for (let count = 0; count < 8; count++) {
      const page = await this.store.page<RecordOf<T>>(table, pk, prefix, limit - items.length, after);
      items.push(...page.items.map(({ payload }) => payload));
      after = page.after;
      if (!after || items.length === limit) break;
    }
    return { items, nextCursor: nextPage(filter, after ? { after } : undefined) };
  }

  listClassrooms(filters: Filters = {}) {
    return this.page<Classroom>('Classrooms', this.classrooms(scopeOf(filters.scope)), 'ROOM#', filters);
  }

  async getClassroom(roomId: string, scope?: string) {
    return (await this.record<Classroom>('Classrooms', this.roomKey(roomId, scopeOf(scope)))).payload;
  }

  async listDevices(roomId: string, filters: Filters = {}) {
    const scope = scopeOf(filters.scope);
    await this.getClassroom(roomId, scope);
    return this.page<Device>('Devices', this.devicePartition(roomId, scope), 'DEVICE#', filters);
  }

  async getDevice(roomId: string, deviceId: string, scope?: string) {
    const partition = this.devicePartition(roomId, scopeOf(scope));
    const key = current(partition, 'DEVICE#', deviceId);
    return (await this.record<Device>('Devices', key)).payload;
  }

  private async create<T extends Revisioned>(
    table: Table, key: Key, payload: T, actor: string, operation: string,
    token: string, input: unknown, roomId?: string,
  ): Promise<T> {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const replay = await this.replay<T>(actor, operation, token, input);
      if (replay.response) return replay.response;
      const writes = this.version(table, key, payload, false);
      if (roomId) {
        await this.activeRoom(roomId);
        writes.push(this.store.checkActiveRoom(this.roomKey(roomId)));
      }
      if (await this.store.commit([...writes, this.saveReplay(replay, payload)])) return payload;
    }
    throw revisionConflict();
  }

  createClassroom(input: Schemas['RoomWrite'], actor: string, token: string) {
    const roomId = randomUUID();
    const payload = { roomId, name: nameOf(input.name), description: input.description ?? '',
      active: input.active ?? true, revision: 1 };
    return this.create('Classrooms', this.roomKey(roomId), payload, actor, 'createClassroom', token, input);
  }

  async seedSampleClassrooms() {
    const seeded: string[] = [];
    for (const number of [1, 2, 3]) {
      const roomId = `sample-room-0${number}`;
      const key = this.roomKey(roomId);
      const payload = { roomId, name: `Phòng mẫu 0${number}`,
        description: 'Dữ liệu mẫu EcoClass (giả lập).', active: true, revision: 1 };
      if (await this.store.get<unknown>('Classrooms', key)) continue;
      if (await this.store.commit(this.version('Classrooms', key, payload, false))) seeded.push(roomId);
      else if (!await this.store.get<unknown>('Classrooms', key)) throw revisionConflict();
    }
    return seeded;
  }

  createDevice(roomId: string, input: Schemas['DeviceWrite'], actor: string, token: string) {
    const deviceId = randomUUID();
    const payload = { roomId, deviceId, name: nameOf(input.name), ratedPowerW: input.ratedPowerW,
      active: input.active ?? true, revision: 1 };
    const key = current(this.devicePartition(roomId), 'DEVICE#', deviceId);
    return this.create('Devices', key, payload, actor, 'createDevice', token, [roomId, input], roomId);
  }

  private async revise<T extends Revisioned & { active: boolean }>(
    table: Table, key: Key, expected: number, update?: Partial<T>, roomId?: string,
  ) {
    const previous = await this.record<T>(table, key);
    if (previous.revision !== expected || previous.retired) throw revisionConflict();
    const payload = { ...previous.payload, ...update, revision: expected + 1 };
    if (!update) payload.active = false;
    const writes = this.version(table, key, payload, !update, expected);
    if (roomId && update) {
      await this.activeRoom(roomId);
      writes.push(this.store.checkActiveRoom(this.roomKey(roomId)));
    }
    if (!await this.store.commit(writes)) throw revisionConflict();
    return payload;
  }

  updateClassroom(roomId: string, input: Schemas['RoomUpdate']) {
    const { expectedRevision, name, ...rest } = input;
    return this.revise<Classroom>('Classrooms', this.roomKey(roomId), expectedRevision, { ...rest, name: nameOf(name) });
  }

  retireClassroom(roomId: string, expected: number) {
    return this.revise<Classroom>('Classrooms', this.roomKey(roomId), expected);
  }

  updateDevice(roomId: string, deviceId: string, input: Schemas['DeviceUpdate']) {
    const { expectedRevision, name, ...rest } = input;
    const key = current(this.devicePartition(roomId), 'DEVICE#', deviceId);
    return this.revise<Device>('Devices', key, expectedRevision, { ...rest, name: nameOf(name) }, roomId);
  }

  retireDevice(roomId: string, deviceId: string, expected: number) {
    const key = current(this.devicePartition(roomId), 'DEVICE#', deviceId);
    return this.revise<Device>('Devices', key, expected);
  }

  async getSchedule(roomId: string, scheduleId: string, scope?: string) {
    const key = current(this.schedulePartition(roomId, scopeOf(scope)), 'SCHED#', scheduleId);
    return (await this.record<Schedule>('Schedules', key)).payload;
  }

  async listSchedules(filters: Filters & { roomId?: string } = {}) {
    const scope = scopeOf(filters.scope);
    if (filters.roomId) {
      await this.getClassroom(filters.roomId, scope);
      return this.page<Schedule>('Schedules', this.schedulePartition(filters.roomId), 'SCHED#', filters);
    }
    const filter = digest(['allSchedules', this.classrooms(scope)]);
    let { after, room, roomAfter } = cursorOf(filter, filters.cursor);
    const limit = Math.min(filters.limit ?? 25, 100);
    const items: Schedule[] = [];
    for (let read = 0; read < 12 && items.length < limit; read++) {
      if (!room) {
        const rooms = await this.store.page<RecordOf<Classroom>>(
          'Classrooms', this.classrooms(scope), 'ROOM#', 1, roomAfter,
        );
        const nextRoom = rooms.items[0];
        if (!nextRoom && !rooms.after) return { items, nextCursor: null };
        roomAfter = nextRoom?.SK ?? rooms.after;
        room = nextRoom?.payload.roomId;
        continue;
      }
      const schedules = await this.store.page<RecordOf<Schedule>>(
        'Schedules', this.schedulePartition(room, scope), 'SCHED#', limit - items.length, after,
      );
      items.push(...schedules.items.map(({ payload }) => payload));
      after = schedules.after;
      if (!after) room = undefined;
    }
    return { items, nextCursor: nextPage(filter, { after, room, roomAfter }) };
  }

  private async overlaps(pk: string, schedule: Schedule, guard?: number): Promise<boolean | undefined> {
    if (!schedule.schedule.enabled) return false;
    let after: string | undefined;
    let overlap = hasOverlappingOccurrences(schedule.schedule);
    while (!overlap) {
      const page = await this.store.page<RecordOf<Schedule>>('Schedules', pk, 'SCHED#', 100, after);
      overlap = page.items.some(({ payload }) => payload.scheduleId !== schedule.scheduleId
        && schedulesOverlap(payload.schedule, schedule.schedule));
      after = page.after;
      if (!after) break;
    }
    const latest = await this.store.get<{ scheduleRevision: number }>('Schedules', { PK: pk, SK: 'META' });
    return latest?.scheduleRevision === guard ? overlap : undefined;
  }

  private async writeSchedule(
    roomId: string, scheduleId: string, schedule?: ScheduleWrite, expected?: number,
    creation?: { actor: string; token: string },
  ): Promise<Schedule> {
    const pk = this.schedulePartition(roomId);
    const key = current(pk, 'SCHED#', scheduleId);
    const meta = { PK: pk, SK: 'META' };
    for (let attempt = 0; attempt < attempts; attempt++) {
      const replay = creation && await this.replay<Schedule>(
        creation.actor, 'createSchedule', creation.token, [roomId, schedule],
      );
      if (replay?.response) return replay.response;
      const guard = (await this.store.get<{ scheduleRevision: number }>('Schedules', meta))?.scheduleRevision;
      const previous = !creation ? await this.record<Schedule>('Schedules', key) : undefined;
      if (previous && (previous.revision !== expected || previous.retired)) throw revisionConflict();
      const content = schedule ? { ...schedule, name: nameOf(schedule.name) }
        : { ...previous!.payload.schedule, enabled: false };
      if (schedule) {
        await this.activeRoom(roomId);
        if (!hasValidScheduleWindow(content)) {
          throw new CoreError(422, 'INVALID_SCHEDULE', 'Khoảng thời gian lịch không hợp lệ.');
        }
      }
      const payload = { roomId, scheduleId, scope: operating, revision: (expected ?? 0) + 1, schedule: content };
      const overlap = await this.overlaps(pk, payload, guard);
      if (overlap === undefined) continue;
      if (overlap) {
        if (creation) {
          const committed = await this.replay<Schedule>(
            creation.actor, 'createSchedule', creation.token, [roomId, schedule],
          );
          if (committed.response) return committed.response;
        }
        throw new CoreError(409, 'SCHEDULE_OVERLAP', 'Lịch giao với một tiết trong cùng phòng.');
      }
      const writes = this.version('Schedules', key, payload, !schedule, expected);
      writes.push(this.store.replace('Schedules', { ...meta, scheduleRevision: (guard ?? 0) + 1 },
        'scheduleRevision', guard));
      if (schedule) writes.push(this.store.checkActiveRoom(this.roomKey(roomId)));
      if (replay) writes.push(this.saveReplay(replay, payload));
      if (await this.store.commit(writes)) return payload;
    }
    throw revisionConflict();
  }

  createSchedule(roomId: string, input: ScheduleWrite, actor: string, token: string) {
    return this.writeSchedule(roomId, randomUUID(), input, undefined, { actor, token });
  }

  updateSchedule(roomId: string, scheduleId: string, input: Schemas['ScheduleUpdate']) {
    return this.writeSchedule(roomId, scheduleId, input.schedule, input.expectedRevision);
  }

  cancelSchedule(roomId: string, scheduleId: string, expected: number) {
    return this.writeSchedule(roomId, scheduleId, undefined, expected);
  }
}
