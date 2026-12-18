import type { components } from '../../shared/src/types/openapi.js';
import type { SimulationCommand } from '../../shared/src/types/mqtt.js';
import type { CommandAckEvent } from '../../shared/src/types/mqtt.js';
import { CoreError, type CoreStore } from './core-store.js';

type Schemas = components['schemas'];
type Run = Schemas['SimulationRun'];
type Action = Pick<Extract<SimulationCommand, { action: 'SET_PRESENCE' }>, 'action' | 'present'>
  | { action: 'START' | 'STOP' };

export const demoScenarios: readonly Schemas['Scenario'][] = [
  { scenarioId: 'normal', name: 'Normal', description: 'Phòng có lịch và hiện diện.' },
  { scenarioId: 'absence', name: 'Absence', description: 'Phòng vắng rồi có người quay lại.' },
  { scenarioId: 'offline', name: 'Offline', description: 'Cảm biến mất kết nối và dùng lịch học.' },
];

export type DemoRoom = Run['rooms'][number] & {
  classroom: Schemas['Classroom'];
  devices: Schemas['Device'][];
  schedules: Schemas['Schedule'][];
};
type Pending = Action & { commandId: string; generation: number; correlationId: string; firstSentAt?: string };
export type DemoRun = {
  PK: string;
  revision: number;
  env: string;
  view: Run;
  snapshot: DemoRoom[];
  settings: Schemas['Settings'];
  pending: Record<string, Pending>;
  generations: Record<string, number>;
  startedAt?: string;
  endedAt?: string;
  scenarioStep?: number;
};
const duration = 20 * 60_000;

export function demoKey(runId: string) {
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(runId)) throw new CoreError(404, 'NOT_FOUND', 'Không tìm thấy lần mô phỏng.');
  return { PK: `SCOPE#DEMO:${runId}#WORK#RUN` };
}

export function demoElapsed(record: DemoRun, now: Date) {
  return record.startedAt
    ? Math.min(duration, Math.max(0, ((record.endedAt ? Date.parse(record.endedAt) : now.getTime())
      - Date.parse(record.startedAt)) * record.view.speed))
    : 0;
}

export function projectDemo(record: DemoRun, now: Date): Run {
  return { ...record.view, simulatedAt: record.startedAt
    ? new Date(Date.parse(record.startedAt) + demoElapsed(record, now)).toISOString() : null };
}

export function queueDemo(record: DemoRun, roomIds: readonly string[], action: Action, correlationId: string) {
  const pending = { ...record.pending };
  const generations = { ...record.generations };
  for (const roomId of roomIds) {
    const generation = (generations[roomId] ?? 0) + 1;
    generations[roomId] = generation;
    pending[roomId] = { ...action, correlationId, generation, commandId: `${record.view.runId}-${roomId}-${generation}` };
  }
  return { ...record, pending, generations };
}

export async function readDemo(store: Pick<CoreStore, 'get'>, runId: string, env: string) {
  const record = await store.get<DemoRun>('WorkItems', demoKey(runId));
  if (!record || record.env !== env) throw new CoreError(404, 'NOT_FOUND', 'Không tìm thấy lần mô phỏng.');
  return record;
}

export function demoAction(record: DemoRun, roomId: string, now: Date): SimulationCommand | undefined {
  const pending = record.pending[roomId];
  if (!pending) return;
  const base = {
    schemaVersion: 1 as const, env: record.env, scope: record.view.scope, roomId, runId: record.view.runId,
    kind: 'SIMULATION_COMMAND' as const, commandId: pending.commandId, correlationId: pending.correlationId,
    generation: pending.generation, expiresAt: new Date(now.getTime() + 10_000).toISOString(),
  };
  if (pending.action === 'START') return { ...base, action: 'START', scenarioId: record.view.scenarioId };
  if (pending.action === 'STOP') return { ...base, action: 'STOP' };
  if ('present' in pending) return { ...base, action: 'SET_PRESENCE', present: pending.present };
}

export function advanceDemo(record: DemoRun, now: Date, correlationId: string): DemoRun {
  const roomIds = record.view.rooms.map(({ roomId }) => roomId);
  const elapsed = demoElapsed(record, now);
  if (record.view.state !== 'RUNNING') return record;
  if (elapsed >= duration) {
    const endedAt = new Date(Date.parse(record.startedAt!) + Math.ceil(duration / record.view.speed)).toISOString();
    return queueDemo({ ...record, endedAt, view: { ...record.view, state: 'STOPPING' } },
      roomIds, { action: 'STOP' }, correlationId);
  }
  if (record.view.scenarioId !== 'absence') return record;
  const step = elapsed >= 8 * 60_000 ? 2 : elapsed >= 2 * 60_000 ? 1 : 0;
  if (step <= (record.scenarioStep ?? 0)) return record;
  return queueDemo({ ...record, scenarioStep: step }, roomIds, { action: 'SET_PRESENCE', present: step === 2 }, correlationId);
}

export function acknowledgeDemo(record: DemoRun, event: Extract<CommandAckEvent, { target: 'SIMULATION' }>, now: Date) {
  const action = record.pending[event.roomId];
  if (record.view.state === 'STOPPED' || record.view.state === 'FAILED' || !action
    || action.commandId !== event.commandId || action.generation !== event.generation
    || action.correlationId !== event.correlationId || !action.firstSentAt) return null;
  const pending = { ...record.pending };
  delete pending[event.roomId];
  const next = { ...record, pending, revision: record.revision + 1 };
  if (event.status === 'FAILED') return { ...next, pending: {}, view: { ...record.view, state: 'FAILED' as const } };
  if (Object.keys(pending).length) return next;
  if (record.view.state === 'PENDING') {
    return { ...next, startedAt: now.toISOString(), view: { ...record.view, state: 'RUNNING' as const } };
  }
  if (record.view.state === 'STOPPING') return { ...next, view: { ...record.view, state: 'STOPPED' as const } };
  return next;
}
