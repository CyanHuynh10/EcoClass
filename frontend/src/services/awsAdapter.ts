import { APP_DEFAULTS } from '../config/env';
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
import { AdapterError, type EcoClassApiAdapter, type MutationOptions } from './apiAdapter';

export interface AwsAdapterOptions {
  baseUrl: string;
  fetchImpl?: typeof fetch;
}

function generateIdempotencyKey(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Adapter AWS Mode phủ đầy đủ 38 operations theo OpenAPI Contract (sẵn sàng cho Phase 09):
 * - Gửi cookie session bằng `credentials: 'include'`, kèm `X-CSRF-Token` (lấy từ Session trong bộ nhớ)
 *   và `Idempotency-Key` cho các thao tác mutation theo contract.
 * - TUYỆT ĐỐI KHÔNG tự động fallback sang Mock Mode khi chưa cấu hình URL, lỗi mạng hoặc API trả lỗi.
 * - Không hardcode endpoint AWS thật hay thông tin xác thực trong mã nguồn.
 */
export class AwsApiAdapter implements EcoClassApiAdapter {
  readonly mode = 'aws' as const;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private csrfToken: string | null = null;

  constructor(options: AwsAdapterOptions) {
    this.baseUrl = options.baseUrl.trim().replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  private assertConfigured(): void {
    if (!this.baseUrl) {
      throw new AdapterError(503, {
        code: 'AWS_API_NOT_CONFIGURED',
        message:
          'Chế độ AWS chưa được cấu hình VITE_API_BASE_URL (tích hợp AWS thuộc Phase 09). Hệ thống không tự chuyển sang Mock Mode.',
        correlationId: 'aws-client-unconfigured',
      });
    }
  }

  private async request<T>(options: {
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    params?: Record<string, string | number | undefined>;
    body?: unknown;
    csrf?: boolean;
    idempotencyKey?: string;
    responseType?: 'json' | 'text' | 'void';
  }): Promise<T> {
    this.assertConfigured();

    const url = new URL(`${this.baseUrl}${options.path}`, globalThis.location?.origin);
    if (options.params) {
      for (const [key, value] of Object.entries(options.params)) {
        if (value !== undefined && value !== '') {
          url.searchParams.set(key, String(value));
        }
      }
    }

    const headers: Record<string, string> = {
      Accept: options.responseType === 'text' ? 'text/csv' : 'application/json',
    };

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (options.csrf && this.csrfToken) {
      headers['X-CSRF-Token'] = this.csrfToken;
    }
    if (options.idempotencyKey) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url.toString(), {
        method: options.method,
        credentials: 'include',
        redirect: 'error',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
    } catch {
      throw new AdapterError(0, {
        code: 'AWS_NETWORK_ERROR',
        message:
          'Không thể kết nối tới API AWS đã cấu hình. Hệ thống giữ nguyên trạng thái lỗi và không tự chuyển sang Mock Mode.',
        correlationId: 'aws-client-network-error',
      });
    }

    if (!response.ok) {
      if (response.status === 401) {
        this.csrfToken = null;
      }

      let apiError: ApiError = {
        code: response.status === 401 ? 'SESSION_REQUIRED' : `HTTP_${response.status}`,
        message:
          response.status === 401
            ? 'Yêu cầu đăng nhập phiên quản trị AWS hợp lệ.'
            : `Yêu cầu AWS trả về mã lỗi HTTP ${response.status}.`,
        correlationId: response.headers.get('x-correlation-id') ?? 'aws-client-unknown',
      };

      try {
        const parsed = (await response.json()) as Partial<ApiError>;
        if (parsed && typeof parsed.code === 'string' && typeof parsed.message === 'string') {
          apiError = {
            code: parsed.code,
            message: parsed.message,
            correlationId: parsed.correlationId ?? apiError.correlationId,
            details: parsed.details,
          };
        }
      } catch {
        // Giữ nguyên lỗi chuẩn hóa phía trên nếu body không phải JSON
      }

      throw new AdapterError(response.status, apiError);
    }

    if (options.responseType === 'void' || response.status === 204) {
      return undefined as T;
    }
    if (options.responseType === 'text') {
      return (await response.text()) as T;
    }
    return (await response.json()) as T;
  }

  // --- Auth (3) ---
  async login(body: LoginRequest): Promise<Session> {
    const session = await this.request<Session>({
      method: 'POST',
      path: '/auth/login',
      body,
    });
    this.csrfToken = session.csrfToken;
    return session;
  }

  async getSession(): Promise<Session> {
    const session = await this.request<Session>({
      method: 'GET',
      path: '/auth/session',
    });
    this.csrfToken = session.csrfToken;
    return session;
  }

  async logout(): Promise<void> {
    try {
      await this.request<void>({
        method: 'POST',
        path: '/auth/logout',
        csrf: true,
        responseType: 'void',
      });
    } finally {
      this.csrfToken = null;
    }
  }

  // --- Dashboard (1) ---
  async getDashboard(query?: DashboardQuery): Promise<Dashboard> {
    return this.request<Dashboard>({
      method: 'GET',
      path: '/dashboard',
      params: {
        scope: query?.scope ?? APP_DEFAULTS.DEFAULT_SCOPE,
        from: query?.from,
        to: query?.to,
      },
    });
  }

  async getComparisonSeries(_query?: DashboardQuery): Promise<EnergyResult | null> {
    void _query;
    this.assertConfigured();
    return null;
  }

  // --- Classrooms (6) ---
  async listClassrooms(query?: ClassroomListQuery): Promise<ClassroomPage> {
    return this.request<ClassroomPage>({
      method: 'GET',
      path: '/classrooms',
      params: {
        scope: query?.scope ?? APP_DEFAULTS.DEFAULT_SCOPE,
        cursor: query?.cursor,
        limit: query?.limit,
      },
    });
  }

  async createClassroom(body: RoomWrite, options?: MutationOptions): Promise<Classroom> {
    return this.request<Classroom>({
      method: 'POST',
      path: '/classrooms',
      body,
      csrf: true,
      idempotencyKey: options?.idempotencyKey ?? generateIdempotencyKey(),
    });
  }

  async getClassroom(roomId: string, scope?: DataScope): Promise<Classroom> {
    return this.request<Classroom>({
      method: 'GET',
      path: `/classrooms/${encodeURIComponent(roomId)}`,
      params: { scope: scope ?? APP_DEFAULTS.DEFAULT_SCOPE },
    });
  }

  async updateClassroom(roomId: string, body: RoomUpdate): Promise<Classroom> {
    return this.request<Classroom>({
      method: 'PUT',
      path: `/classrooms/${encodeURIComponent(roomId)}`,
      body,
      csrf: true,
    });
  }

  async retireClassroom(roomId: string, expectedRevision: number): Promise<void> {
    return this.request<void>({
      method: 'DELETE',
      path: `/classrooms/${encodeURIComponent(roomId)}`,
      params: { expectedRevision },
      csrf: true,
      responseType: 'void',
    });
  }

  async getRoomStatus(roomId: string, scope?: DataScope): Promise<RoomStatus> {
    return this.request<RoomStatus>({
      method: 'GET',
      path: `/classrooms/${encodeURIComponent(roomId)}/status`,
      params: { scope: scope ?? APP_DEFAULTS.DEFAULT_SCOPE },
    });
  }

  // --- Devices (5) ---
  async listDevices(roomId: string, query?: DeviceListQuery): Promise<DevicePage> {
    return this.request<DevicePage>({
      method: 'GET',
      path: `/classrooms/${encodeURIComponent(roomId)}/devices`,
      params: {
        scope: query?.scope ?? APP_DEFAULTS.DEFAULT_SCOPE,
        cursor: query?.cursor,
        limit: query?.limit,
      },
    });
  }

  async createDevice(
    roomId: string,
    body: DeviceWrite,
    options?: MutationOptions,
  ): Promise<Device> {
    return this.request<Device>({
      method: 'POST',
      path: `/classrooms/${encodeURIComponent(roomId)}/devices`,
      body,
      csrf: true,
      idempotencyKey: options?.idempotencyKey ?? generateIdempotencyKey(),
    });
  }

  async getDevice(roomId: string, deviceId: string, scope?: DataScope): Promise<Device> {
    return this.request<Device>({
      method: 'GET',
      path: `/classrooms/${encodeURIComponent(roomId)}/devices/${encodeURIComponent(deviceId)}`,
      params: { scope: scope ?? APP_DEFAULTS.DEFAULT_SCOPE },
    });
  }

  async updateDevice(roomId: string, deviceId: string, body: DeviceUpdate): Promise<Device> {
    return this.request<Device>({
      method: 'PUT',
      path: `/classrooms/${encodeURIComponent(roomId)}/devices/${encodeURIComponent(deviceId)}`,
      body,
      csrf: true,
    });
  }

  async retireDevice(roomId: string, deviceId: string, expectedRevision: number): Promise<void> {
    return this.request<void>({
      method: 'DELETE',
      path: `/classrooms/${encodeURIComponent(roomId)}/devices/${encodeURIComponent(deviceId)}`,
      params: { expectedRevision },
      csrf: true,
      responseType: 'void',
    });
  }

  // --- Schedules (5) ---
  async listSchedules(query?: ScheduleListQuery): Promise<SchedulePage> {
    return this.request<SchedulePage>({
      method: 'GET',
      path: '/schedules',
      params: {
        scope: query?.scope ?? APP_DEFAULTS.DEFAULT_SCOPE,
        roomId: query?.roomId,
        cursor: query?.cursor,
        limit: query?.limit,
      },
    });
  }

  async createSchedule(
    roomId: string,
    body: ScheduleWrite,
    options?: MutationOptions,
  ): Promise<Schedule> {
    return this.request<Schedule>({
      method: 'POST',
      path: `/classrooms/${encodeURIComponent(roomId)}/schedules`,
      body,
      csrf: true,
      idempotencyKey: options?.idempotencyKey ?? generateIdempotencyKey(),
    });
  }

  async getSchedule(roomId: string, scheduleId: string, scope?: DataScope): Promise<Schedule> {
    return this.request<Schedule>({
      method: 'GET',
      path: `/classrooms/${encodeURIComponent(roomId)}/schedules/${encodeURIComponent(scheduleId)}`,
      params: { scope: scope ?? APP_DEFAULTS.DEFAULT_SCOPE },
    });
  }

  async updateSchedule(
    roomId: string,
    scheduleId: string,
    body: ScheduleUpdate,
  ): Promise<Schedule> {
    return this.request<Schedule>({
      method: 'PUT',
      path: `/classrooms/${encodeURIComponent(roomId)}/schedules/${encodeURIComponent(scheduleId)}`,
      body,
      csrf: true,
    });
  }

  async cancelSchedule(
    roomId: string,
    scheduleId: string,
    expectedRevision: number,
  ): Promise<void> {
    return this.request<void>({
      method: 'DELETE',
      path: `/classrooms/${encodeURIComponent(roomId)}/schedules/${encodeURIComponent(scheduleId)}`,
      params: { expectedRevision },
      csrf: true,
      responseType: 'void',
    });
  }

  // --- Control (5) ---
  async createRoomOverride(
    roomId: string,
    body: OverrideWrite,
    options?: MutationOptions,
  ): Promise<Command> {
    return this.request<Command>({
      method: 'POST',
      path: `/control/rooms/${encodeURIComponent(roomId)}/overrides`,
      body,
      csrf: true,
      idempotencyKey: options?.idempotencyKey ?? generateIdempotencyKey(),
    });
  }

  async cancelRoomOverride(
    roomId: string,
    body: OverrideCancel,
    options?: MutationOptions,
  ): Promise<Command> {
    return this.request<Command>({
      method: 'POST',
      path: `/control/rooms/${encodeURIComponent(roomId)}/override-cancellations`,
      body,
      csrf: true,
      idempotencyKey: options?.idempotencyKey ?? generateIdempotencyKey(),
    });
  }

  async createDeviceOverride(
    roomId: string,
    deviceId: string,
    body: OverrideWrite,
    options?: MutationOptions,
  ): Promise<Command> {
    return this.request<Command>({
      method: 'POST',
      path: `/control/rooms/${encodeURIComponent(roomId)}/devices/${encodeURIComponent(deviceId)}/overrides`,
      body,
      csrf: true,
      idempotencyKey: options?.idempotencyKey ?? generateIdempotencyKey(),
    });
  }

  async cancelDeviceOverride(
    roomId: string,
    deviceId: string,
    body: OverrideCancel,
    options?: MutationOptions,
  ): Promise<Command> {
    return this.request<Command>({
      method: 'POST',
      path: `/control/rooms/${encodeURIComponent(roomId)}/devices/${encodeURIComponent(deviceId)}/override-cancellations`,
      body,
      csrf: true,
      idempotencyKey: options?.idempotencyKey ?? generateIdempotencyKey(),
    });
  }

  async getCommand(commandId: string, scope?: DataScope): Promise<Command> {
    return this.request<Command>({
      method: 'GET',
      path: `/control/commands/${encodeURIComponent(commandId)}`,
      params: { scope: scope ?? APP_DEFAULTS.DEFAULT_SCOPE },
    });
  }

  // --- Energy (4) ---
  async createEnergyReport(body: ReportQuery, options?: MutationOptions): Promise<ReportJob> {
    return this.request<ReportJob>({
      method: 'POST',
      path: '/energy/reports',
      body,
      csrf: true,
      idempotencyKey: options?.idempotencyKey ?? generateIdempotencyKey(),
    });
  }

  async getEnergyReportJob(jobId: string, scope?: DataScope): Promise<ReportJob> {
    return this.request<ReportJob>({
      method: 'GET',
      path: `/energy/reports/${encodeURIComponent(jobId)}`,
      params: { scope: scope ?? APP_DEFAULTS.DEFAULT_SCOPE },
    });
  }

  async getEnergyResult(jobId: string, query?: EnergyResultQuery): Promise<EnergyResult> {
    return this.request<EnergyResult>({
      method: 'GET',
      path: `/energy/reports/${encodeURIComponent(jobId)}/result`,
      params: {
        scope: query?.scope ?? APP_DEFAULTS.DEFAULT_SCOPE,
        cursor: query?.cursor,
        limit: query?.limit,
      },
    });
  }

  async downloadEnergyCsv(jobId: string, scope?: DataScope): Promise<string> {
    return this.request<string>({
      method: 'GET',
      path: `/energy/reports/${encodeURIComponent(jobId)}/csv`,
      params: { scope: scope ?? APP_DEFAULTS.DEFAULT_SCOPE },
      responseType: 'text',
    });
  }

  // --- Activity & Alerts (2) ---
  async listActivity(query?: ActivityListQuery): Promise<ActivityPage> {
    return this.request<ActivityPage>({
      method: 'GET',
      path: '/activity',
      params: {
        scope: query?.scope ?? APP_DEFAULTS.DEFAULT_SCOPE,
        cursor: query?.cursor,
        limit: query?.limit,
        roomId: query?.roomId,
        from: query?.from,
        to: query?.to,
        category: query?.category,
        severity: query?.severity,
        q: query?.q,
      },
    });
  }

  async listAlerts(query?: AlertListQuery): Promise<ActivityPage> {
    return this.request<ActivityPage>({
      method: 'GET',
      path: '/activity/alerts',
      params: {
        scope: query?.scope ?? APP_DEFAULTS.DEFAULT_SCOPE,
        cursor: query?.cursor,
        limit: query?.limit,
        roomId: query?.roomId,
        from: query?.from,
        to: query?.to,
        category: query?.category,
        q: query?.q,
      },
    });
  }

  // --- Simulation (5) ---
  async listScenarios(query?: ScenarioListQuery): Promise<ScenarioPage> {
    return this.request<ScenarioPage>({
      method: 'GET',
      path: '/simulation/scenarios',
      params: {
        cursor: query?.cursor,
        limit: query?.limit,
      },
    });
  }

  async startSimulation(
    body: SimulationStart,
    options?: MutationOptions,
  ): Promise<SimulationRun> {
    return this.request<SimulationRun>({
      method: 'POST',
      path: '/simulation/runs',
      body,
      csrf: true,
      idempotencyKey: options?.idempotencyKey ?? generateIdempotencyKey(),
    });
  }

  async getSimulationRun(runId: string): Promise<SimulationRun> {
    return this.request<SimulationRun>({
      method: 'GET',
      path: `/simulation/runs/${encodeURIComponent(runId)}`,
    });
  }

  async stopSimulationRun(runId: string, options?: MutationOptions): Promise<SimulationRun> {
    return this.request<SimulationRun>({
      method: 'POST',
      path: `/simulation/runs/${encodeURIComponent(runId)}/stop`,
      csrf: true,
      idempotencyKey: options?.idempotencyKey ?? generateIdempotencyKey(),
    });
  }

  async setSimulationPresence(
    runId: string,
    body: SimulationPresence,
    options?: MutationOptions,
  ): Promise<SimulationRun> {
    return this.request<SimulationRun>({
      method: 'PUT',
      path: `/simulation/runs/${encodeURIComponent(runId)}/presence`,
      body,
      csrf: true,
      idempotencyKey: options?.idempotencyKey ?? generateIdempotencyKey(),
    });
  }

  // --- Settings (2) ---
  async getSettings(): Promise<Settings> {
    return this.request<Settings>({
      method: 'GET',
      path: '/settings',
    });
  }

  async updateSettings(body: SettingsUpdate): Promise<Settings> {
    return this.request<Settings>({
      method: 'PATCH',
      path: '/settings',
      body,
      csrf: true,
    });
  }
}
