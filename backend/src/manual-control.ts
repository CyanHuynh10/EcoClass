import type { components } from '../../shared/src/types/openapi.js';
import type { CommandWorkItem } from './command-worker.js';
import type { CoreStore } from './core-store.js';

type Schemas = components['schemas'];
type Status = Schemas['CommandStatus'];

export type OverrideSlot = {
  PK: string;
  revision: number;
  overrideId: string;
  state: Schemas['DesiredState'];
  expiresAt: string;
  cancelled: boolean;
};

export type OverrideTarget = { deviceId: string; jobId?: string; status?: Status };
export type OverrideGroup = {
  PK: string;
  kind: 'OVERRIDE_GROUP';
  revision: number;
  correlationId: string;
  scope: string;
  roomId: string;
  commandId: string;
  overrideId: string;
  expiresAt: string | null;
  createdAt: string;
  targets: OverrideTarget[];
  GSI1PK?: string;
  GSI1SK?: string;
};

export function overrideKey(scope: string, roomId: string, deviceId?: string) {
  return { PK: `SCOPE#${scope}#WORK#OVERRIDE#ROOM#${roomId}#${deviceId ? 'DEVICE#' + deviceId : 'ROOM'}` };
}

export function overrideDueKey(scope: string, roomId: string) {
  return `SCOPE#${scope}#DUE#OVERRIDE#ROOM#${roomId}`;
}

export function activeOverride(device: OverrideSlot | undefined, room: OverrideSlot | undefined, now: Date) {
  return [device, room].find((entry) => entry && !entry.cancelled && Date.parse(entry.expiresAt) > now.getTime());
}

export async function projectOverride(store: Pick<CoreStore, 'get'>, group: OverrideGroup): Promise<Schemas['Command']> {
  const targets = await Promise.all(group.targets.map(async (target) => {
    const job = target.jobId ? await store.get<CommandWorkItem>('WorkItems', {
      PK: `SCOPE#${group.scope}#WORK#${target.jobId}`,
    }) : undefined;
    return { job, status: job?.status ?? target.status ?? 'PENDING' };
  }));
  const statuses = new Set(targets.map(({ status }) => status));
  const status = statuses.has('PENDING') ? 'PENDING' : statuses.size === 0 ? 'SUPERSEDED'
    : statuses.size === 1 ? [...statuses][0] : 'PARTIAL';
  const jobs = targets.flatMap(({ job }) => job ? [job] : []);
  const deadlines = jobs.filter((job) => job.status === 'PENDING' && job.phase === 'WAIT').map((job) => job.dueAt).sort();
  return {
    commandId: group.commandId, roomId: group.roomId, scope: group.scope, correlationId: group.correlationId,
    overrideId: group.overrideId, overrideExpiresAt: group.expiresAt, createdAt: group.createdAt,
    status, deadlineAt: deadlines[0] ?? null,
    devices: jobs.map((job) => ({
      deviceId: job.deviceId, commandId: job.commandId, generation: job.generation, attempt: job.attempt,
      status: job.status, reported: job.finalReported ?? 'UNKNOWN',
    })),
  };
}
