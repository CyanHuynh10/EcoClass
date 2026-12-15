import type { components } from './openapi.js';

type Schemas = components['schemas'];

type Attempt = 0 | 1 | 2;

interface RoomMessage {
  schemaVersion: 1;
  env: string;
  scope: Schemas['DataScope'];
  roomId: Schemas['Id'];
  correlationId: Schemas['Id'];
}

interface SimulatorEvent extends RoomMessage {
  eventId: Schemas['Id'];
  streamEpoch: Schemas['Id'];
  sequence: number;
  occurredAt: Schemas['UtcTimestamp'];
  sentAt: Schemas['UtcTimestamp'];
}

export interface PresenceEvent extends SimulatorEvent {
  kind: 'PRESENCE';
  present: boolean;
}

export interface HeartbeatEvent extends SimulatorEvent {
  kind: 'HEARTBEAT';
}

type SimulationAction =
  | { action: 'SET_PRESENCE'; present: boolean }
  | { action: 'START'; scenarioId: Schemas['Id'] }
  | { action: 'STOP' };

export type SimulationCommand = RoomMessage &
  SimulationAction & {
    kind: 'SIMULATION_COMMAND';
    runId: Schemas['Id'];
    commandId: Schemas['Id'];
    generation: number;
    expiresAt: Schemas['UtcTimestamp'];
  };

interface CommandAck extends SimulatorEvent {
  kind: 'COMMAND_ACK';
  commandId: Schemas['Id'];
  generation: number;
}

type DeviceAck = CommandAck & {
  target: 'DEVICE';
  deviceId: Schemas['Id'];
  attempt: Attempt;
} & (
    | { status: 'APPLIED'; reported: Schemas['DesiredState']; shadowVersion: number }
    | { status: 'FAILED'; errorCode: string }
  );

type SimulationAck = CommandAck & {
  target: 'SIMULATION';
  runId: Schemas['Id'];
} & ({ status: 'APPLIED' } | { status: 'FAILED'; errorCode: string });

export type CommandAckEvent = DeviceAck | SimulationAck;

export type RoomEvent = PresenceEvent | HeartbeatEvent | CommandAckEvent;

export interface DesiredDevice {
  state: Schemas['DesiredState'];
  commandId: Schemas['Id'];
  generation: number;
  attempt: Attempt;
  expiresAt: Schemas['UtcTimestamp'];
  correlationId: Schemas['Id'];
}

export interface ReportedDevice extends Omit<DesiredDevice, 'state'> {
  state: Schemas['ResourceState'];
  observedAt: Schemas['UtcTimestamp'];
}

export interface ShadowPatch {
  state: {
    desired?: { devices: Record<Schemas['Id'], DesiredDevice | null> };
    reported?: { devices: Record<Schemas['Id'], ReportedDevice | null> };
  };
  version?: number;
  clientToken?: string;
}
