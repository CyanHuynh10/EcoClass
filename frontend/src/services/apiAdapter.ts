import type { ApiMode } from '../config/env';
import type {
  ActivityListQuery,
  ActivityPage,
  AlertListQuery,
  ApiError,
  Classroom,
  ClassroomListQuery,
  ClassroomPage,
  Command,
  Dashboard,
  DashboardQuery,
  DataScope,
  Device,
  DeviceListQuery,
  DevicePage,
  DeviceUpdate,
  DeviceWrite,
  EnergyResult,
  EnergyResultQuery,
  LoginRequest,
  OpenApiOperationId,
  OverrideCancel,
  OverrideWrite,
  ReportJob,
  ReportQuery,
  RoomStatus,
  RoomUpdate,
  RoomWrite,
  ScenarioListQuery,
  ScenarioPage,
  Schedule,
  ScheduleListQuery,
  SchedulePage,
  ScheduleUpdate,
  ScheduleWrite,
  Session,
  Settings,
  SettingsUpdate,
  SimulationPresence,
  SimulationRun,
  SimulationStart,
} from '../types/contract';

/** Lỗi chuẩn hóa theo components.schemas.Error của OpenAPI 3.0 */
export class AdapterError extends Error {
  readonly status: number;
  readonly code: string;
  readonly correlationId: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, payload: ApiError) {
    super(payload.message);
    this.name = 'AdapterError';
    this.status = status;
    this.code = payload.code;
    this.correlationId = payload.correlationId;
    this.details = payload.details;
  }
}

export type MockScenarioId =
  | 'operating_complete'
  | 'operating_partial'
  | 'operating_unknown'
  | 'operating_negative'
  | 'operating_zero_baseline'
  | 'operating_empty'
  | 'operating_error';

/** Chế độ phản hồi ACK giả lập chỉ dùng để kiểm thử luồng UI ở Mock Mode */
export type MockAckBehavior = 'ack' | 'timeout' | 'error' | 'partial';

/** Chế độ kết quả báo cáo năng lượng giả lập ở Mock Mode */
export type MockEnergyJobMode =
  | 'complete'
  | 'partial'
  | 'unknown'
  | 'negative'
  | 'zero_baseline'
  | 'failed_timeout'
  | 'failed_scan_limit';

export interface MutationOptions {
  /** Cho phép truyền Idempotency-Key tường minh khi thử lại cùng thao tác */
  idempotencyKey?: string;
}

/**
 * Bản đồ đối chiếu đầy đủ 38 operations trong shared/contracts/openapi.yaml.
 * TypeScript kiểm tra ở lúc biên dịch rằng không thiếu bất kỳ operationId nào.
 */
export const CONTRACT_OPERATION_MAP: Record<
  OpenApiOperationId,
  { method: string; path: string; adapterMethod: keyof EcoClassApiAdapter }
> = {
  login: { method: 'POST', path: '/auth/login', adapterMethod: 'login' },
  getSession: { method: 'GET', path: '/auth/session', adapterMethod: 'getSession' },
  logout: { method: 'POST', path: '/auth/logout', adapterMethod: 'logout' },
  getDashboard: { method: 'GET', path: '/dashboard', adapterMethod: 'getDashboard' },
  listClassrooms: { method: 'GET', path: '/classrooms', adapterMethod: 'listClassrooms' },
  createClassroom: { method: 'POST', path: '/classrooms', adapterMethod: 'createClassroom' },
  getClassroom: { method: 'GET', path: '/classrooms/{roomId}', adapterMethod: 'getClassroom' },
  updateClassroom: { method: 'PUT', path: '/classrooms/{roomId}', adapterMethod: 'updateClassroom' },
  retireClassroom: { method: 'DELETE', path: '/classrooms/{roomId}', adapterMethod: 'retireClassroom' },
  getRoomStatus: { method: 'GET', path: '/classrooms/{roomId}/status', adapterMethod: 'getRoomStatus' },
  listDevices: { method: 'GET', path: '/classrooms/{roomId}/devices', adapterMethod: 'listDevices' },
  createDevice: { method: 'POST', path: '/classrooms/{roomId}/devices', adapterMethod: 'createDevice' },
  getDevice: { method: 'GET', path: '/classrooms/{roomId}/devices/{deviceId}', adapterMethod: 'getDevice' },
  updateDevice: { method: 'PUT', path: '/classrooms/{roomId}/devices/{deviceId}', adapterMethod: 'updateDevice' },
  retireDevice: { method: 'DELETE', path: '/classrooms/{roomId}/devices/{deviceId}', adapterMethod: 'retireDevice' },
  listSchedules: { method: 'GET', path: '/schedules', adapterMethod: 'listSchedules' },
  createSchedule: { method: 'POST', path: '/classrooms/{roomId}/schedules', adapterMethod: 'createSchedule' },
  getSchedule: { method: 'GET', path: '/classrooms/{roomId}/schedules/{scheduleId}', adapterMethod: 'getSchedule' },
  updateSchedule: { method: 'PUT', path: '/classrooms/{roomId}/schedules/{scheduleId}', adapterMethod: 'updateSchedule' },
  cancelSchedule: { method: 'DELETE', path: '/classrooms/{roomId}/schedules/{scheduleId}', adapterMethod: 'cancelSchedule' },
  createRoomOverride: { method: 'POST', path: '/control/rooms/{roomId}/overrides', adapterMethod: 'createRoomOverride' },
  cancelRoomOverride: { method: 'POST', path: '/control/rooms/{roomId}/override-cancellations', adapterMethod: 'cancelRoomOverride' },
  createDeviceOverride: { method: 'POST', path: '/control/rooms/{roomId}/devices/{deviceId}/overrides', adapterMethod: 'createDeviceOverride' },
  cancelDeviceOverride: { method: 'POST', path: '/control/rooms/{roomId}/devices/{deviceId}/override-cancellations', adapterMethod: 'cancelDeviceOverride' },
  getCommand: { method: 'GET', path: '/control/commands/{commandId}', adapterMethod: 'getCommand' },
  createEnergyReport: { method: 'POST', path: '/energy/reports', adapterMethod: 'createEnergyReport' },
  getEnergyReportJob: { method: 'GET', path: '/energy/reports/{jobId}', adapterMethod: 'getEnergyReportJob' },
  getEnergyResult: { method: 'GET', path: '/energy/reports/{jobId}/result', adapterMethod: 'getEnergyResult' },
  downloadEnergyCsv: { method: 'GET', path: '/energy/reports/{jobId}/csv', adapterMethod: 'downloadEnergyCsv' },
  listActivity: { method: 'GET', path: '/activity', adapterMethod: 'listActivity' },
  listAlerts: { method: 'GET', path: '/activity/alerts', adapterMethod: 'listAlerts' },
  listScenarios: { method: 'GET', path: '/simulation/scenarios', adapterMethod: 'listScenarios' },
  startSimulation: { method: 'POST', path: '/simulation/runs', adapterMethod: 'startSimulation' },
  getSimulationRun: { method: 'GET', path: '/simulation/runs/{runId}', adapterMethod: 'getSimulationRun' },
  stopSimulationRun: { method: 'POST', path: '/simulation/runs/{runId}/stop', adapterMethod: 'stopSimulationRun' },
  setSimulationPresence: { method: 'PUT', path: '/simulation/runs/{runId}/presence', adapterMethod: 'setSimulationPresence' },
  getSettings: { method: 'GET', path: '/settings', adapterMethod: 'getSettings' },
  updateSettings: { method: 'PATCH', path: '/settings', adapterMethod: 'updateSettings' },
};

/**
 * Interface adapter dùng chung cho Mock Mode (Phase 08) và AWS Mode (Phase 09).
 * Bao phủ đầy đủ 38 operations OpenAPI 3.0 để Phase 09 chỉ cần đổi adapter mà không đổi giao diện.
 */
export interface EcoClassApiAdapter {
  readonly mode: ApiMode;

  // Auth (3)
  login(body: LoginRequest): Promise<Session>;
  getSession(): Promise<Session>;
  logout(): Promise<void>;

  // Dashboard (1)
  getDashboard(query?: DashboardQuery): Promise<Dashboard>;
  /** Chuỗi EnergyResult hỗ trợ biểu đồ so sánh Dashboard ở Mock Mode; AWS Mode trả null (không quét Athena khi polling) */
  getComparisonSeries(query?: DashboardQuery): Promise<EnergyResult | null>;

  // Classrooms (6)
  listClassrooms(query?: ClassroomListQuery): Promise<ClassroomPage>;
  createClassroom(body: RoomWrite, options?: MutationOptions): Promise<Classroom>;
  getClassroom(roomId: string, scope?: DataScope): Promise<Classroom>;
  updateClassroom(roomId: string, body: RoomUpdate): Promise<Classroom>;
  retireClassroom(roomId: string, expectedRevision: number): Promise<void>;
  getRoomStatus(roomId: string, scope?: DataScope): Promise<RoomStatus>;

  // Devices (5)
  listDevices(roomId: string, query?: DeviceListQuery): Promise<DevicePage>;
  createDevice(roomId: string, body: DeviceWrite, options?: MutationOptions): Promise<Device>;
  getDevice(roomId: string, deviceId: string, scope?: DataScope): Promise<Device>;
  updateDevice(roomId: string, deviceId: string, body: DeviceUpdate): Promise<Device>;
  retireDevice(roomId: string, deviceId: string, expectedRevision: number): Promise<void>;

  // Schedules (5)
  listSchedules(query?: ScheduleListQuery): Promise<SchedulePage>;
  createSchedule(roomId: string, body: ScheduleWrite, options?: MutationOptions): Promise<Schedule>;
  getSchedule(roomId: string, scheduleId: string, scope?: DataScope): Promise<Schedule>;
  updateSchedule(roomId: string, scheduleId: string, body: ScheduleUpdate): Promise<Schedule>;
  cancelSchedule(roomId: string, scheduleId: string, expectedRevision: number): Promise<void>;

  // Control (5)
  createRoomOverride(roomId: string, body: OverrideWrite, options?: MutationOptions): Promise<Command>;
  cancelRoomOverride(roomId: string, body: OverrideCancel, options?: MutationOptions): Promise<Command>;
  createDeviceOverride(
    roomId: string,
    deviceId: string,
    body: OverrideWrite,
    options?: MutationOptions,
  ): Promise<Command>;
  cancelDeviceOverride(
    roomId: string,
    deviceId: string,
    body: OverrideCancel,
    options?: MutationOptions,
  ): Promise<Command>;
  getCommand(commandId: string, scope?: DataScope): Promise<Command>;

  // Energy (4)
  createEnergyReport(body: ReportQuery, options?: MutationOptions): Promise<ReportJob>;
  getEnergyReportJob(jobId: string, scope?: DataScope): Promise<ReportJob>;
  getEnergyResult(jobId: string, query?: EnergyResultQuery): Promise<EnergyResult>;
  downloadEnergyCsv(jobId: string, scope?: DataScope): Promise<string>;

  // Activity & Alerts (2)
  listActivity(query?: ActivityListQuery): Promise<ActivityPage>;
  listAlerts(query?: AlertListQuery): Promise<ActivityPage>;

  // Simulation (5)
  listScenarios(query?: ScenarioListQuery): Promise<ScenarioPage>;
  startSimulation(body: SimulationStart, options?: MutationOptions): Promise<SimulationRun>;
  getSimulationRun(runId: string): Promise<SimulationRun>;
  stopSimulationRun(runId: string, options?: MutationOptions): Promise<SimulationRun>;
  setSimulationPresence(
    runId: string,
    body: SimulationPresence,
    options?: MutationOptions,
  ): Promise<SimulationRun>;

  // Settings (2)
  getSettings(): Promise<Settings>;
  updateSettings(body: SettingsUpdate): Promise<Settings>;

  // Công cụ điều khiển kịch bản kiểm thử chỉ tồn tại trong Mock Mode
  setMockScenario?(scenario: MockScenarioId): void;
  getMockScenario?(): MockScenarioId;
  setMockAckBehavior?(behavior: MockAckBehavior): void;
  getMockAckBehavior?(): MockAckBehavior;
  setMockEnergyJobMode?(mode: MockEnergyJobMode): void;
  getMockEnergyJobMode?(): MockEnergyJobMode;
  expireMockSession?(): void;
  listMockActiveOverrides?(scope?: DataScope): Array<{
    overrideId: string;
    roomId: string;
    deviceId: string | null;
    desired: 'ON' | 'OFF';
    expiresAt: string;
  }>;
  listMockSimulationRuns?(): SimulationRun[];
}
