import { APP_DEFAULTS } from '../config/env';
import type {
  Activity,
  ActivityListQuery,
  ActivityPage,
  AlertListQuery,
  Classroom,
  ClassroomListQuery,
  ClassroomPage,
  Command,
  Dashboard,
  DashboardQuery,
  DataScope,
  DesiredState,
  Device,
  DeviceCommand,
  DeviceListQuery,
  DevicePage,
  DeviceState,
  DeviceUpdate,
  DeviceWrite,
  EnergyResult,
  EnergyResultQuery,
  EnergyRow,
  EnergySummary,
  LoginRequest,
  OverrideCancel,
  OverrideWrite,
  ReportJob,
  ReportQuery,
  ResourceState,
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
import {
  AdapterError,
  type EcoClassApiAdapter,
  type MockAckBehavior,
  type MockEnergyJobMode,
  type MockScenarioId,
  type MutationOptions,
} from './apiAdapter';
import {
  INITIAL_ACTIVITIES,
  INITIAL_DEMO_DEVICES,
  INITIAL_DEMO_SCHEDULES,
  INITIAL_OPERATING_DEVICES,
  INITIAL_OPERATING_SCHEDULES,
  INITIAL_SETTINGS,
  MOCK_LOCAL_CREDENTIALS,
  SIMULATION_SCENARIOS,
} from './mockDomainFixtures';
import {
  buildDemoBundle,
  buildOperatingBundle,
  DEMO_CLASSROOMS,
  OPERATING_CLASSROOMS,
  type MockScopeBundle,
} from './mockFixtures';
import {
  findOverlappingSchedule,
  serializeEnergyResultToCsv,
  validateScheduleWrite,
} from './mockScheduleUtils';

const MOCK_SESSION_STORAGE_KEY = 'ecoclass_mock_session_v1';
const MAX_REPORT_RANGE_MS = APP_DEFAULTS.MAX_REPORT_RANGE_DAYS * 24 * 60 * 60 * 1000;

export interface MockAdapterOptions {
  initialScenario?: MockScenarioId;
  /** Độ trễ mô phỏng (ms), mặc định 120ms để thấy trạng thái tải mượt; truyền 0 trong unit test */
  latencyMs?: number;
  /** Bắt buộc có phiên đăng nhập mock hợp lệ khi gọi các API bảo vệ */
  requireAuth?: boolean;
  /** Khởi tạo sẵn phiên đăng nhập mock (chỉ dùng cho unit test không kiểm thử luồng login) */
  initialAuthenticated?: boolean;
  /** Lưu phiên mock vào sessionStorage để giữ trạng thái khi tải lại trang local */
  persistSession?: boolean;
}

interface ActiveOverrideRecord {
  overrideId: string;
  scope: DataScope;
  roomId: string;
  deviceId: string | null;
  desired: DesiredState;
  expiresAt: string;
}

interface StoredCommandRecord {
  command: Command;
  pollCount: number;
  behavior: MockAckBehavior;
  targetDesiredByDevice: Record<string, DesiredState>;
  isCancellation: boolean;
}

interface StoredReportJobRecord {
  job: ReportJob;
  pollCount: number;
  energyMode: MockEnergyJobMode;
  result: EnergyResult | null;
}

interface StoredScopeData {
  scope: DataScope;
  classrooms: Classroom[];
  devices: Device[];
  schedules: Schedule[];
  roomStatuses: RoomStatus[];
  startedAt: string;
}

interface StoredSimulationRun {
  run: SimulationRun;
  pollCount: number;
  realStartedAtMs: number;
  simBaseMs: number;
}

function wait(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms));
}

function validateTimeRange(from?: string, to?: string): void {
  const hasFrom = Boolean(from);
  const hasTo = Boolean(to);
  if (hasFrom !== hasTo) {
    throw new AdapterError(400, {
      code: 'INVALID_TIME_RANGE',
      message: 'Phải truyền đủ cả hai tham số from và to (hoặc bỏ trống cả hai).',
      correlationId: 'mock-corr-invalid-range',
    });
  }
  if (from && to) {
    const fromMs = Date.parse(from);
    const toMs = Date.parse(to);
    if (Number.isNaN(fromMs) || Number.isNaN(toMs) || fromMs >= toMs) {
      throw new AdapterError(400, {
        code: 'INVALID_TIME_RANGE',
        message: 'Mốc from phải nhỏ hơn mốc to và đúng chuẩn ISO 8601 UTC.',
        correlationId: 'mock-corr-invalid-range-order',
      });
    }
  }
}

function paginateItems<T>(
  items: T[],
  cursor?: string,
  limit = 25,
): { items: T[]; nextCursor: string | null } {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  let startIndex = 0;
  if (cursor) {
    const parsed = Number.parseInt(cursor.replace(/^mock-cursor-/, ''), 10);
    if (!Number.isNaN(parsed) && parsed >= 0) {
      startIndex = parsed;
    }
  }
  const page = items.slice(startIndex, startIndex + safeLimit);
  const nextIndex = startIndex + page.length;
  return {
    items: structuredClone(page),
    nextCursor: nextIndex < items.length ? `mock-cursor-${nextIndex}` : null,
  };
}

function loadStoredSession(): Session | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(MOCK_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Session;
    if (parsed && typeof parsed.username === 'string' && typeof parsed.expiresAt === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function saveStoredSession(session: Session | null): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    if (!session) {
      window.sessionStorage.removeItem(MOCK_SESSION_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(MOCK_SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // Bỏ qua nếu môi trường test không cho phép ghi sessionStorage
  }
}

/**
 * Adapter Mock Mode chạy hoàn toàn tại local (Phase 08), bao phủ đủ 38 operations OpenAPI.
 * Tuyệt đối không gọi AWS; tách biệt ranh giới OPERATING và DEMO:<runId>.
 */
export class MockApiAdapter implements EcoClassApiAdapter {
  readonly mode = 'mock' as const;
  private scenario: MockScenarioId;
  private ackBehavior: MockAckBehavior = 'ack';
  private energyJobMode: MockEnergyJobMode = 'complete';
  private readonly latencyMs: number;
  private readonly requireAuth: boolean;
  private readonly persistSession: boolean;

  private seq = 100;
  private session: Session | null = null;
  private settings: Settings;
  private scopes = new Map<DataScope, StoredScopeData>();
  private activeOverrides = new Map<string, ActiveOverrideRecord>();
  private commands = new Map<string, StoredCommandRecord>();
  private reportJobs = new Map<string, StoredReportJobRecord>();
  private activities: Activity[];
  private simulationRuns = new Map<string, StoredSimulationRun>();

  constructor(options?: MockAdapterOptions) {
    this.scenario = options?.initialScenario ?? 'operating_complete';
    this.latencyMs = options?.latencyMs ?? 120;
    this.requireAuth = options?.requireAuth ?? false;
    this.persistSession = options?.persistSession ?? false;
    this.settings = structuredClone(INITIAL_SETTINGS);
    this.activities = structuredClone(INITIAL_ACTIVITIES);

    if (options?.initialAuthenticated) {
      this.session = this.createSessionRecord(MOCK_LOCAL_CREDENTIALS.username);
    } else if (this.persistSession) {
      this.session = loadStoredSession();
    }

    // Khởi tạo phạm vi OPERATING
    const operatingBundle = buildOperatingBundle('operating_complete');
    this.scopes.set(APP_DEFAULTS.DEFAULT_SCOPE, {
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      classrooms: structuredClone(OPERATING_CLASSROOMS),
      devices: structuredClone(INITIAL_OPERATING_DEVICES),
      schedules: structuredClone(INITIAL_OPERATING_SCHEDULES),
      roomStatuses: structuredClone(operatingBundle.dashboard.rooms),
      startedAt: '2026-12-23T17:00:00.000Z',
    });

    // Khởi tạo override mẫu tương ứng với P302 trong fixture mặc định
    this.activeOverrides.set('ovr-mock-p302-light', {
      overrideId: 'ovr-mock-p302-light',
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      roomId: 'sample-room-03',
      deviceId: 'dev-p302-light',
      desired: 'ON',
      expiresAt: new Date(Date.now() + 25 * 60 * 1000).toISOString(),
    });

    // Khởi tạo phạm vi DEMO mẫu sẵn có (Phase 07 parity)
    const demoBundle = buildDemoBundle(APP_DEFAULTS.DEMO_SAMPLE_SCOPE);
    this.scopes.set(APP_DEFAULTS.DEMO_SAMPLE_SCOPE, {
      scope: APP_DEFAULTS.DEMO_SAMPLE_SCOPE,
      classrooms: structuredClone(DEMO_CLASSROOMS),
      devices: structuredClone(INITIAL_DEMO_DEVICES),
      schedules: structuredClone(INITIAL_DEMO_SCHEDULES),
      roomStatuses: structuredClone(demoBundle.dashboard.rooms),
      startedAt: '2026-12-18T02:00:00.000Z',
    });

    this.simulationRuns.set('run-demo-01', {
      run: {
        runId: 'run-demo-01',
        scope: APP_DEFAULTS.DEMO_SAMPLE_SCOPE,
        scenarioId: 'absence',
        speed: 10,
        state: 'RUNNING',
        simulatedAt: '2026-12-18T05:20:00.000Z',
        correlationId: 'mock-corr-demo-001',
        rooms: [
          { sourceRoomId: 'sample-room-01', roomId: 'demo-room-01' },
          { sourceRoomId: 'sample-room-02', roomId: 'demo-room-02' },
        ],
      },
      pollCount: 2,
      realStartedAtMs: Date.now(),
      simBaseMs: Date.parse('2026-12-18T05:20:00.000Z'),
    });
  }

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${this.seq}`;
  }

  private createSessionRecord(username: string): Session {
    const expiresAt = new Date(
      Date.now() + this.settings.adminSessionHours * 60 * 60 * 1000,
    ).toISOString();
    return {
      username,
      expiresAt,
      csrfToken: this.nextId('mock-csrf-token'),
      correlationId: this.nextId('mock-corr-auth'),
    };
  }

  private assertAuthenticated(): void {
    if (!this.requireAuth) return;
    if (!this.session) {
      throw new AdapterError(401, {
        code: 'SESSION_REQUIRED',
        message: 'Phiên đăng nhập chưa tồn tại. Vui lòng đăng nhập quản trị viên (Mock Mode).',
        correlationId: this.nextId('mock-corr-401'),
      });
    }
    if (Date.parse(this.session.expiresAt) <= Date.now()) {
      this.session = null;
      if (this.persistSession) saveStoredSession(null);
      throw new AdapterError(401, {
        code: 'SESSION_EXPIRED',
        message: 'Phiên đăng nhập đã hết hạn (tối đa 8 giờ). Vui lòng đăng nhập lại.',
        correlationId: this.nextId('mock-corr-401-exp'),
      });
    }
  }

  private appendActivity(
    entry: Omit<Activity, 'eventId' | 'occurredAt' | 'correlationId'>,
  ): void {
    this.activities.unshift({
      eventId: this.nextId('evt-mock'),
      occurredAt: new Date().toISOString(),
      correlationId: this.nextId('mock-corr-evt'),
      ...entry,
    });
  }

  private getScopeStore(scope?: DataScope): StoredScopeData {
    const resolved = scope ?? APP_DEFAULTS.DEFAULT_SCOPE;
    const store = this.scopes.get(resolved);
    if (store) return store;

    if (resolved.startsWith('DEMO:')) {
      throw new AdapterError(404, {
        code: 'SIMULATION_RUN_NOT_FOUND',
        message: `Không tìm thấy phiên mô phỏng ${resolved} trong dữ liệu Mock Mode.`,
        correlationId: this.nextId('mock-corr-demo-404'),
      });
    }

    throw new AdapterError(400, {
      code: 'INVALID_SCOPE',
      message: `Phạm vi dữ liệu không hợp lệ: ${resolved}.`,
      correlationId: this.nextId('mock-corr-bad-scope'),
    });
  }

  private resolveDashboardBundle(scope?: DataScope): MockScopeBundle {
    const resolvedScope = scope ?? APP_DEFAULTS.DEFAULT_SCOPE;

    if (this.scenario === 'operating_error' && resolvedScope === APP_DEFAULTS.DEFAULT_SCOPE) {
      throw new AdapterError(503, {
        code: 'UPSTREAM_UNAVAILABLE',
        message: 'Mô phỏng lỗi dịch vụ: không thể đọc tổng hợp năng lượng từ nguồn dữ liệu.',
        correlationId: 'mock-corr-err-503-p07',
      });
    }

    // Các kịch bản kiểm thử biên Phase 07 trên OPERATING vẫn giữ nguyên fixture chuẩn
    if (
      resolvedScope === APP_DEFAULTS.DEFAULT_SCOPE &&
      this.scenario !== 'operating_complete'
    ) {
      const safeScenario =
        this.scenario === 'operating_error' ? 'operating_complete' : this.scenario;
      return buildOperatingBundle(safeScenario);
    }

    if (resolvedScope === APP_DEFAULTS.DEMO_SAMPLE_SCOPE) {
      const baseDemo = buildDemoBundle(resolvedScope);
      const store = this.getScopeStore(resolvedScope);
      return {
        ...baseDemo,
        classrooms: structuredClone(store.classrooms),
        dashboard: {
          ...baseDemo.dashboard,
          rooms: structuredClone(store.roomStatuses),
        },
      };
    }

    const store = this.getScopeStore(resolvedScope);
    if (resolvedScope === APP_DEFAULTS.DEFAULT_SCOPE) {
      const base = buildOperatingBundle('operating_complete');
      const activeRoomIds = new Set(store.classrooms.filter((c) => c.active).map((c) => c.roomId));
      const liveRooms = store.roomStatuses.filter((r) => activeRoomIds.has(r.roomId));
      return {
        ...base,
        classrooms: structuredClone(store.classrooms),
        dashboard: {
          ...base.dashboard,
          rooms: structuredClone(liveRooms),
        },
      };
    }

    // Phiên DEMO mới khởi tạo trong Mock Mode
    const items: EnergyRow[] = store.classrooms.map((room, idx) => {
      const baseline = Number((3.6 + idx * 0.9).toFixed(2));
      const ecoclass = Number((baseline * 0.58).toFixed(2));
      const saved = Number((baseline - ecoclass).toFixed(2));
      return {
        from: store.startedAt,
        to: new Date().toISOString(),
        roomId: room.roomId,
        deviceId: null,
        values: {
          baselineKwh: baseline,
          ecoclassKwh: ecoclass,
          savedKwh: saved,
          savingRatePct: baseline > 0 ? Number(((saved / baseline) * 100).toFixed(1)) : null,
          coveragePct: 100,
          quality: 'COMPLETE',
          estimated: true,
        },
      };
    });

    const totalBaseline = Number(items.reduce((s, r) => s + r.values.baselineKwh, 0).toFixed(2));
    const totalEco = Number(items.reduce((s, r) => s + (r.values.ecoclassKwh ?? 0), 0).toFixed(2));
    const totalSaved = Number((totalBaseline - totalEco).toFixed(2));
    const totals: EnergySummary = {
      baselineKwh: totalBaseline,
      ecoclassKwh: totalEco,
      savedKwh: totalSaved,
      savingRatePct: totalBaseline > 0 ? Number(((totalSaved / totalBaseline) * 100).toFixed(1)) : null,
      coveragePct: 100,
      quality: 'COMPLETE',
      estimated: true,
    };

    const nowIso = new Date().toISOString();
    return {
      scope: resolvedScope,
      classrooms: structuredClone(store.classrooms),
      dashboard: {
        scope: resolvedScope,
        asOf: nowIso,
        rooms: structuredClone(store.roomStatuses),
        energy: totals,
        correlationId: this.nextId('mock-corr-demo-dash'),
      },
      comparisonSeries: {
        jobId: this.nextId('mock-job-demo'),
        scope: resolvedScope,
        from: store.startedAt,
        to: nowIso,
        timezone: 'Asia/Ho_Chi_Minh',
        totals,
        items,
        nextCursor: null,
        correlationId: this.nextId('mock-corr-demo-series'),
      },
    };
  }

  // --- Mock-only test controls ---
  setMockScenario(scenario: MockScenarioId): void {
    this.scenario = scenario;
  }

  getMockScenario(): MockScenarioId {
    return this.scenario;
  }

  setMockAckBehavior(behavior: MockAckBehavior): void {
    this.ackBehavior = behavior;
  }

  getMockAckBehavior(): MockAckBehavior {
    return this.ackBehavior;
  }

  setMockEnergyJobMode(mode: MockEnergyJobMode): void {
    this.energyJobMode = mode;
  }

  getMockEnergyJobMode(): MockEnergyJobMode {
    return this.energyJobMode;
  }

  expireMockSession(): void {
    if (this.session) {
      this.session = {
        ...this.session,
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      };
      if (this.persistSession) saveStoredSession(this.session);
    }
  }

  listMockActiveOverrides(scope: DataScope = APP_DEFAULTS.DEFAULT_SCOPE) {
    const now = Date.now();
    const list: Array<{
      overrideId: string;
      roomId: string;
      deviceId: string | null;
      desired: DesiredState;
      expiresAt: string;
    }> = [];
    for (const ovr of this.activeOverrides.values()) {
      if (ovr.scope === scope && Date.parse(ovr.expiresAt) > now) {
        list.push({
          overrideId: ovr.overrideId,
          roomId: ovr.roomId,
          deviceId: ovr.deviceId,
          desired: ovr.desired,
          expiresAt: ovr.expiresAt,
        });
      }
    }
    return list;
  }

  listMockSimulationRuns(): SimulationRun[] {
    return Array.from(this.simulationRuns.values()).map((entry) => structuredClone(entry.run));
  }

  // --- 1..3 Auth ---
  async login(body: LoginRequest): Promise<Session> {
    await wait(this.latencyMs);
    const username = body.username.trim();
    if (!username || !body.password) {
      throw new AdapterError(400, {
        code: 'INVALID_REQUEST',
        message: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.',
        correlationId: this.nextId('mock-corr-login-400'),
      });
    }
    if (
      username !== MOCK_LOCAL_CREDENTIALS.username ||
      body.password !== MOCK_LOCAL_CREDENTIALS.password
    ) {
      throw new AdapterError(401, {
        code: 'INVALID_CREDENTIALS',
        message:
          'Sai tên đăng nhập hoặc mật khẩu Mock Mode. Dùng thông tin giả lập hiển thị bên dưới.',
        correlationId: this.nextId('mock-corr-login-401'),
      });
    }

    const session = this.createSessionRecord(username);
    this.session = session;
    if (this.persistSession) saveStoredSession(session);

    this.appendActivity({
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      roomId: null,
      category: 'AUTH',
      severity: 'INFO',
      message: `Đăng nhập quản trị viên mô phỏng (${username}) thành công.`,
    });

    return structuredClone(session);
  }

  async getSession(): Promise<Session> {
    await wait(Math.min(this.latencyMs, 40));
    if (!this.session) {
      throw new AdapterError(401, {
        code: 'SESSION_REQUIRED',
        message: 'Chưa có phiên đăng nhập hiện hành.',
        correlationId: this.nextId('mock-corr-sess-401'),
      });
    }
    if (Date.parse(this.session.expiresAt) <= Date.now()) {
      this.session = null;
      if (this.persistSession) saveStoredSession(null);
      throw new AdapterError(401, {
        code: 'SESSION_EXPIRED',
        message: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
        correlationId: this.nextId('mock-corr-sess-exp'),
      });
    }
    return structuredClone(this.session);
  }

  async logout(): Promise<void> {
    await wait(Math.min(this.latencyMs, 60));
    const user = this.session?.username ?? 'admin-mock';
    this.session = null;
    if (this.persistSession) saveStoredSession(null);
    this.appendActivity({
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      roomId: null,
      category: 'AUTH',
      severity: 'INFO',
      message: `Đã đăng xuất và thu hồi phiên mô phỏng (${user}).`,
    });
  }

  // --- 4 Dashboard ---
  async getDashboard(query?: DashboardQuery): Promise<Dashboard> {
    this.assertAuthenticated();
    validateTimeRange(query?.from, query?.to);
    await wait(this.latencyMs);
    const bundle = this.resolveDashboardBundle(query?.scope);
    return structuredClone(bundle.dashboard);
  }

  async getComparisonSeries(query?: DashboardQuery): Promise<EnergyResult | null> {
    this.assertAuthenticated();
    validateTimeRange(query?.from, query?.to);
    await wait(Math.min(this.latencyMs, 50));
    const bundle = this.resolveDashboardBundle(query?.scope);
    return structuredClone(bundle.comparisonSeries);
  }

  // --- 5..10 Classrooms ---
  async listClassrooms(query?: ClassroomListQuery): Promise<ClassroomPage> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const resolvedScope = query?.scope ?? APP_DEFAULTS.DEFAULT_SCOPE;
    if (
      resolvedScope === APP_DEFAULTS.DEFAULT_SCOPE &&
      this.scenario !== 'operating_complete'
    ) {
      const bundle = this.resolveDashboardBundle(resolvedScope);
      return paginateItems(bundle.classrooms, query?.cursor, query?.limit ?? 25);
    }
    const store = this.getScopeStore(resolvedScope);
    return paginateItems(store.classrooms, query?.cursor, query?.limit ?? 25);
  }

  async createClassroom(body: RoomWrite, _options?: MutationOptions): Promise<Classroom> {
    void _options;
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const name = body.name.trim();
    if (!name) {
      throw new AdapterError(422, {
        code: 'VALIDATION_ERROR',
        message: 'Tên phòng học không được để trống.',
        correlationId: this.nextId('mock-corr-room-422'),
      });
    }

    const store = this.getScopeStore(APP_DEFAULTS.DEFAULT_SCOPE);
    const roomId = this.nextId('room-mock');
    const created: Classroom = {
      roomId,
      name,
      description: (body.description ?? '').trim(),
      active: body.active ?? true,
      revision: 1,
    };
    store.classrooms.push(created);
    store.roomStatuses.push({
      roomId,
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      connection: 'ONLINE',
      presence: 'ABSENT',
      controlMode: 'AUTOMATIC',
      deviceStates: [],
      warningCodes: [],
    });

    this.appendActivity({
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      roomId,
      category: 'SYSTEM',
      severity: 'INFO',
      message: `Tạo phòng học mới: ${created.name} (${roomId}).`,
    });

    return structuredClone(created);
  }

  async getClassroom(roomId: string, scope?: DataScope): Promise<Classroom> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(scope);
    const found = store.classrooms.find((r) => r.roomId === roomId);
    if (!found) {
      throw new AdapterError(404, {
        code: 'ROOM_NOT_FOUND',
        message: `Không tìm thấy phòng học ${roomId} trong phạm vi ${store.scope}.`,
        correlationId: this.nextId('mock-corr-room-404'),
      });
    }
    return structuredClone(found);
  }

  async updateClassroom(roomId: string, body: RoomUpdate): Promise<Classroom> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(APP_DEFAULTS.DEFAULT_SCOPE);
    const room = store.classrooms.find((r) => r.roomId === roomId);
    if (!room) {
      throw new AdapterError(404, {
        code: 'ROOM_NOT_FOUND',
        message: `Không tìm thấy phòng học ${roomId}.`,
        correlationId: this.nextId('mock-corr-room-404'),
      });
    }
    if (room.revision !== body.expectedRevision) {
      throw new AdapterError(409, {
        code: 'REVISION_CONFLICT',
        message: `Phòng ${roomId} đã thay đổi (revision hiện tại ${room.revision}, yêu cầu ${body.expectedRevision}).`,
        correlationId: this.nextId('mock-corr-rev-409'),
      });
    }
    if (!body.name.trim()) {
      throw new AdapterError(422, {
        code: 'VALIDATION_ERROR',
        message: 'Tên phòng học không được để trống.',
        correlationId: this.nextId('mock-corr-room-422'),
      });
    }

    room.name = body.name.trim();
    room.description = (body.description ?? room.description).trim();
    if (body.active !== undefined) {
      room.active = body.active;
    }
    room.revision += 1;

    this.appendActivity({
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      roomId,
      category: 'SYSTEM',
      severity: 'INFO',
      message: `Cập nhật phòng học ${room.name} (revision ${room.revision}).`,
    });

    return structuredClone(room);
  }

  async retireClassroom(roomId: string, expectedRevision: number): Promise<void> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(APP_DEFAULTS.DEFAULT_SCOPE);
    const room = store.classrooms.find((r) => r.roomId === roomId);
    if (!room) {
      throw new AdapterError(404, {
        code: 'ROOM_NOT_FOUND',
        message: `Không tìm thấy phòng học ${roomId}.`,
        correlationId: this.nextId('mock-corr-room-404'),
      });
    }
    if (room.revision !== expectedRevision) {
      throw new AdapterError(409, {
        code: 'REVISION_CONFLICT',
        message: `Xung đột revision khi ngừng sử dụng phòng ${roomId} (hiện tại ${room.revision}).`,
        correlationId: this.nextId('mock-corr-rev-409'),
      });
    }
    room.active = false;
    room.revision += 1;

    this.appendActivity({
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      roomId,
      category: 'SYSTEM',
      severity: 'WARNING',
      message: `Đã ngừng sử dụng phòng học ${room.name} (giữ lại lịch sử dữ liệu).`,
    });
  }

  async getRoomStatus(roomId: string, scope?: DataScope): Promise<RoomStatus> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const bundle = this.resolveDashboardBundle(scope);
    const found = bundle.dashboard.rooms.find((r) => r.roomId === roomId);
    if (found) return structuredClone(found);

    const store = this.getScopeStore(scope);
    const direct = store.roomStatuses.find((r) => r.roomId === roomId);
    if (!direct) {
      throw new AdapterError(404, {
        code: 'ROOM_NOT_FOUND',
        message: `Không tìm thấy trạng thái phòng ${roomId} trong phạm vi ${store.scope}.`,
        correlationId: this.nextId('mock-corr-status-404'),
      });
    }
    return structuredClone(direct);
  }

  // --- 11..15 Devices ---
  async listDevices(roomId: string, query?: DeviceListQuery): Promise<DevicePage> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(query?.scope);
    const roomExists = store.classrooms.some((r) => r.roomId === roomId);
    if (!roomExists) {
      throw new AdapterError(404, {
        code: 'ROOM_NOT_FOUND',
        message: `Không tìm thấy phòng học ${roomId} trong phạm vi ${store.scope}.`,
        correlationId: this.nextId('mock-corr-dev-room-404'),
      });
    }
    const items = store.devices.filter((d) => d.roomId === roomId);
    return paginateItems(items, query?.cursor, query?.limit ?? 25);
  }

  async createDevice(
    roomId: string,
    body: DeviceWrite,
    _options?: MutationOptions,
  ): Promise<Device> {
    void _options;
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(APP_DEFAULTS.DEFAULT_SCOPE);
    const room = store.classrooms.find((r) => r.roomId === roomId);
    if (!room) {
      throw new AdapterError(404, {
        code: 'ROOM_NOT_FOUND',
        message: `Không tìm thấy phòng học ${roomId}.`,
        correlationId: this.nextId('mock-corr-room-404'),
      });
    }
    if (!body.name.trim()) {
      throw new AdapterError(422, {
        code: 'VALIDATION_ERROR',
        message: 'Tên thiết bị không được để trống.',
        correlationId: this.nextId('mock-corr-dev-422'),
      });
    }
    if (!Number.isFinite(body.ratedPowerW) || body.ratedPowerW <= 0) {
      throw new AdapterError(422, {
        code: 'VALIDATION_ERROR',
        message: 'Công suất định mức (W) phải là số lớn hơn 0.',
        correlationId: this.nextId('mock-corr-dev-power-422'),
      });
    }

    const device: Device = {
      deviceId: this.nextId('dev-mock'),
      roomId,
      name: body.name.trim(),
      ratedPowerW: Math.round(body.ratedPowerW),
      active: body.active ?? true,
      revision: 1,
    };
    store.devices.push(device);

    const status = store.roomStatuses.find((r) => r.roomId === roomId);
    if (status) {
      status.deviceStates.push({
        deviceId: device.deviceId,
        desired: 'OFF',
        reported: 'OFF',
        connection: status.connection,
        commandStatus: null,
        observedAt: new Date().toISOString(),
        generation: 1,
      });
    }

    this.appendActivity({
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      roomId,
      category: 'SYSTEM',
      severity: 'INFO',
      message: `Thêm thiết bị ${device.name} (${device.ratedPowerW} W) vào phòng ${room.name}.`,
    });

    return structuredClone(device);
  }

  async getDevice(roomId: string, deviceId: string, scope?: DataScope): Promise<Device> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(scope);
    const found = store.devices.find((d) => d.roomId === roomId && d.deviceId === deviceId);
    if (!found) {
      throw new AdapterError(404, {
        code: 'DEVICE_NOT_FOUND',
        message: `Không tìm thấy thiết bị ${deviceId} trong phòng ${roomId}.`,
        correlationId: this.nextId('mock-corr-dev-404'),
      });
    }
    return structuredClone(found);
  }

  async updateDevice(roomId: string, deviceId: string, body: DeviceUpdate): Promise<Device> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(APP_DEFAULTS.DEFAULT_SCOPE);
    const dev = store.devices.find((d) => d.roomId === roomId && d.deviceId === deviceId);
    if (!dev) {
      throw new AdapterError(404, {
        code: 'DEVICE_NOT_FOUND',
        message: `Không tìm thấy thiết bị ${deviceId}.`,
        correlationId: this.nextId('mock-corr-dev-404'),
      });
    }
    if (dev.revision !== body.expectedRevision) {
      throw new AdapterError(409, {
        code: 'REVISION_CONFLICT',
        message: `Xung đột revision thiết bị ${deviceId} (hiện tại ${dev.revision}).`,
        correlationId: this.nextId('mock-corr-rev-409'),
      });
    }
    if (!body.name.trim() || !Number.isFinite(body.ratedPowerW) || body.ratedPowerW <= 0) {
      throw new AdapterError(422, {
        code: 'VALIDATION_ERROR',
        message: 'Tên thiết bị không được rỗng và công suất phải > 0 W.',
        correlationId: this.nextId('mock-corr-dev-422'),
      });
    }

    dev.name = body.name.trim();
    dev.ratedPowerW = Math.round(body.ratedPowerW);
    if (body.active !== undefined) dev.active = body.active;
    dev.revision += 1;

    this.appendActivity({
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      roomId,
      category: 'SYSTEM',
      severity: 'INFO',
      message: `Cập nhật thiết bị ${dev.name} (${dev.ratedPowerW} W, revision ${dev.revision}).`,
    });

    return structuredClone(dev);
  }

  async retireDevice(roomId: string, deviceId: string, expectedRevision: number): Promise<void> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(APP_DEFAULTS.DEFAULT_SCOPE);
    const dev = store.devices.find((d) => d.roomId === roomId && d.deviceId === deviceId);
    if (!dev) {
      throw new AdapterError(404, {
        code: 'DEVICE_NOT_FOUND',
        message: `Không tìm thấy thiết bị ${deviceId}.`,
        correlationId: this.nextId('mock-corr-dev-404'),
      });
    }
    if (dev.revision !== expectedRevision) {
      throw new AdapterError(409, {
        code: 'REVISION_CONFLICT',
        message: `Xung đột revision khi ngừng dùng thiết bị ${deviceId}.`,
        correlationId: this.nextId('mock-corr-rev-409'),
      });
    }
    dev.active = false;
    dev.revision += 1;

    this.appendActivity({
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      roomId,
      category: 'SYSTEM',
      severity: 'WARNING',
      message: `Ngừng sử dụng thiết bị ${dev.name} (bảo toàn lịch sử năng lượng).`,
    });
  }

  // --- 16..20 Schedules ---
  async listSchedules(query?: ScheduleListQuery): Promise<SchedulePage> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(query?.scope);
    const filtered = query?.roomId
      ? store.schedules.filter((s) => s.roomId === query.roomId)
      : store.schedules;
    return paginateItems(filtered, query?.cursor, query?.limit ?? 25);
  }

  async createSchedule(
    roomId: string,
    body: ScheduleWrite,
    _options?: MutationOptions,
  ): Promise<Schedule> {
    void _options;
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(APP_DEFAULTS.DEFAULT_SCOPE);
    if (!store.classrooms.some((r) => r.roomId === roomId)) {
      throw new AdapterError(404, {
        code: 'ROOM_NOT_FOUND',
        message: `Không tìm thấy phòng học ${roomId}.`,
        correlationId: this.nextId('mock-corr-sch-room-404'),
      });
    }

    const validationError = validateScheduleWrite(body);
    if (validationError) {
      throw new AdapterError(422, {
        code: 'VALIDATION_ERROR',
        message: validationError,
        correlationId: this.nextId('mock-corr-sch-422'),
      });
    }

    const roomSchedules = store.schedules.filter((s) => s.roomId === roomId);
    const overlap = findOverlappingSchedule(body, roomSchedules);
    if (overlap) {
      throw new AdapterError(409, {
        code: 'SCHEDULE_OVERLAP',
        message: `Trùng khung giờ với lịch "${overlap.schedule.name}" (${overlap.scheduleId}) trong cùng phòng.`,
        correlationId: this.nextId('mock-corr-sch-409'),
        details: { conflictingScheduleId: overlap.scheduleId },
      });
    }

    const created: Schedule = {
      scheduleId: this.nextId('sch-mock'),
      roomId,
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      revision: 1,
      schedule: structuredClone(body),
    };
    store.schedules.push(created);

    this.appendActivity({
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      roomId,
      category: 'SCHEDULE',
      severity: 'INFO',
      message: `Tạo lịch học "${created.schedule.name}" (${created.schedule.kind}).`,
    });

    return structuredClone(created);
  }

  async getSchedule(roomId: string, scheduleId: string, scope?: DataScope): Promise<Schedule> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(scope);
    const found = store.schedules.find(
      (s) => s.roomId === roomId && s.scheduleId === scheduleId,
    );
    if (!found) {
      throw new AdapterError(404, {
        code: 'SCHEDULE_NOT_FOUND',
        message: `Không tìm thấy lịch học ${scheduleId}.`,
        correlationId: this.nextId('mock-corr-sch-404'),
      });
    }
    return structuredClone(found);
  }

  async updateSchedule(
    roomId: string,
    scheduleId: string,
    body: ScheduleUpdate,
  ): Promise<Schedule> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(APP_DEFAULTS.DEFAULT_SCOPE);
    const existing = store.schedules.find(
      (s) => s.roomId === roomId && s.scheduleId === scheduleId,
    );
    if (!existing) {
      throw new AdapterError(404, {
        code: 'SCHEDULE_NOT_FOUND',
        message: `Không tìm thấy lịch học ${scheduleId}.`,
        correlationId: this.nextId('mock-corr-sch-404'),
      });
    }
    if (existing.revision !== body.expectedRevision) {
      throw new AdapterError(409, {
        code: 'REVISION_CONFLICT',
        message: `Xung đột revision lịch ${scheduleId} (hiện tại ${existing.revision}).`,
        correlationId: this.nextId('mock-corr-rev-409'),
      });
    }

    const validationError = validateScheduleWrite(body.schedule);
    if (validationError) {
      throw new AdapterError(422, {
        code: 'VALIDATION_ERROR',
        message: validationError,
        correlationId: this.nextId('mock-corr-sch-422'),
      });
    }

    const roomSchedules = store.schedules.filter((s) => s.roomId === roomId);
    const overlap = findOverlappingSchedule(body.schedule, roomSchedules, scheduleId);
    if (overlap) {
      throw new AdapterError(409, {
        code: 'SCHEDULE_OVERLAP',
        message: `Trùng khung giờ với lịch "${overlap.schedule.name}" (${overlap.scheduleId}) trong cùng phòng.`,
        correlationId: this.nextId('mock-corr-sch-409'),
        details: { conflictingScheduleId: overlap.scheduleId },
      });
    }

    existing.schedule = structuredClone(body.schedule);
    existing.revision += 1;

    this.appendActivity({
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      roomId,
      category: 'SCHEDULE',
      severity: 'INFO',
      message: `Cập nhật lịch học "${existing.schedule.name}" (revision ${existing.revision}).`,
    });

    return structuredClone(existing);
  }

  async cancelSchedule(
    roomId: string,
    scheduleId: string,
    expectedRevision: number,
  ): Promise<void> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(APP_DEFAULTS.DEFAULT_SCOPE);
    const idx = store.schedules.findIndex(
      (s) => s.roomId === roomId && s.scheduleId === scheduleId,
    );
    if (idx === -1) {
      throw new AdapterError(404, {
        code: 'SCHEDULE_NOT_FOUND',
        message: `Không tìm thấy lịch học ${scheduleId}.`,
        correlationId: this.nextId('mock-corr-sch-404'),
      });
    }
    if (store.schedules[idx].revision !== expectedRevision) {
      throw new AdapterError(409, {
        code: 'REVISION_CONFLICT',
        message: `Xung đột revision khi hủy lịch ${scheduleId}.`,
        correlationId: this.nextId('mock-corr-rev-409'),
      });
    }
    const [removed] = store.schedules.splice(idx, 1);

    this.appendActivity({
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      roomId,
      category: 'SCHEDULE',
      severity: 'WARNING',
      message: `Hủy lịch học "${removed.schedule.name}" (${scheduleId}).`,
    });
  }

  // --- 21..25 Control ---
  private validateOverrideDuration(durationMinutes: number): void {
    if (
      !Number.isInteger(durationMinutes) ||
      durationMinutes < APP_DEFAULTS.OVERRIDE_MIN_MINUTES ||
      durationMinutes > APP_DEFAULTS.OVERRIDE_MAX_MINUTES
    ) {
      throw new AdapterError(422, {
        code: 'INVALID_OVERRIDE_DURATION',
        message: `Thời hạn override phải là số nguyên từ ${APP_DEFAULTS.OVERRIDE_MIN_MINUTES} đến ${APP_DEFAULTS.OVERRIDE_MAX_MINUTES} phút.`,
        correlationId: this.nextId('mock-corr-ovr-422'),
      });
    }
  }

  private recomputeRoomControlMode(room: RoomStatus): void {
    const now = Date.now();
    const hasOverride = Array.from(this.activeOverrides.values()).some(
      (ovr) =>
        ovr.scope === room.scope &&
        ovr.roomId === room.roomId &&
        Date.parse(ovr.expiresAt) > now,
    );

    if (room.connection === 'OFFLINE' || room.connection === 'UNKNOWN') {
      room.controlMode = hasOverride ? 'MANUAL_OVERRIDE' : 'SCHEDULE_FALLBACK';
    } else {
      room.controlMode = hasOverride ? 'MANUAL_OVERRIDE' : 'AUTOMATIC';
    }

    const warnings = new Set(room.warningCodes);
    if (hasOverride) {
      warnings.add('MANUAL_OVERRIDE_ACTIVE');
    } else {
      warnings.delete('MANUAL_OVERRIDE_ACTIVE');
    }
    if (room.deviceStates.some((d) => d.commandStatus === 'PENDING')) {
      warnings.add('COMMAND_PENDING');
    } else {
      warnings.delete('COMMAND_PENDING');
    }
    if (room.deviceStates.some((d) => d.commandStatus === 'TIMED_OUT')) {
      warnings.add('COMMAND_TIMED_OUT');
    } else {
      warnings.delete('COMMAND_TIMED_OUT');
    }
    room.warningCodes = Array.from(warnings);
  }

  private enqueueControlCommand(params: {
    scope: DataScope;
    room: RoomStatus;
    targetDeviceStates: DeviceState[];
    targetDesiredByDevice: Record<string, DesiredState>;
    overrideId: string | null;
    overrideExpiresAt: string | null;
    isCancellation: boolean;
  }): Command {
    const commandId = this.nextId('cmd-mock');
    const createdAt = new Date().toISOString();
    const deadlineAt = new Date(
      Date.now() + this.settings.ackTimeoutSeconds * 1000,
    ).toISOString();

    const devices: DeviceCommand[] = params.targetDeviceStates.map((ds) => {
      const nextGen = ds.generation + 1;
      const desired = params.targetDesiredByDevice[ds.deviceId];
      // Chỉ cập nhật desired + PENDING; KHÔNG cập nhật reported trước khi nhận ACK hợp lệ
      ds.desired = desired;
      ds.commandStatus = 'PENDING';
      ds.generation = nextGen;

      return {
        deviceId: ds.deviceId,
        commandId,
        generation: nextGen,
        status: 'PENDING',
        attempt: 0,
        reported: ds.reported,
      };
    });

    this.recomputeRoomControlMode(params.room);

    const command: Command = {
      commandId,
      roomId: params.room.roomId,
      scope: params.scope,
      overrideId: params.overrideId,
      overrideExpiresAt: params.overrideExpiresAt,
      correlationId: this.nextId('mock-corr-cmd'),
      status: 'PENDING',
      createdAt,
      deadlineAt,
      devices,
    };

    const effectiveBehavior: MockAckBehavior =
      params.room.connection === 'OFFLINE' || params.room.connection === 'UNKNOWN'
        ? 'timeout'
        : this.ackBehavior;

    this.commands.set(commandId, {
      command,
      pollCount: 0,
      behavior: effectiveBehavior,
      targetDesiredByDevice: params.targetDesiredByDevice,
      isCancellation: params.isCancellation,
    });

    return structuredClone(command);
  }

  async createRoomOverride(
    roomId: string,
    body: OverrideWrite,
    _options?: MutationOptions,
  ): Promise<Command> {
    void _options;
    this.assertAuthenticated();
    await wait(this.latencyMs);
    this.validateOverrideDuration(body.durationMinutes);

    const store = this.getScopeStore(body.scope);
    const room = store.roomStatuses.find((r) => r.roomId === roomId);
    if (!room) {
      throw new AdapterError(404, {
        code: 'ROOM_NOT_FOUND',
        message: `Không tìm thấy phòng ${roomId} trong phạm vi ${body.scope}.`,
        correlationId: this.nextId('mock-corr-ctrl-404'),
      });
    }

    const overrideId = this.nextId('ovr-room');
    const expiresAt = new Date(Date.now() + body.durationMinutes * 60 * 1000).toISOString();

    // Xóa override cấp phòng cũ nếu có, nhưng GIỮ NGUYÊN override cấp thiết bị (quy tắc ưu tiên info.md mục 14)
    for (const [id, ovr] of this.activeOverrides.entries()) {
      if (ovr.scope === body.scope && ovr.roomId === roomId && ovr.deviceId === null) {
        this.activeOverrides.delete(id);
      }
    }
    this.activeOverrides.set(overrideId, {
      overrideId,
      scope: body.scope,
      roomId,
      deviceId: null,
      desired: body.desired,
      expiresAt,
    });

    // Thiết bị có override riêng vẫn giữ ưu tiên cao hơn override toàn phòng
    const now = Date.now();
    const deviceOverrides = new Map<string, ActiveOverrideRecord>();
    for (const ovr of this.activeOverrides.values()) {
      if (
        ovr.scope === body.scope &&
        ovr.roomId === roomId &&
        ovr.deviceId !== null &&
        Date.parse(ovr.expiresAt) > now
      ) {
        deviceOverrides.set(ovr.deviceId, ovr);
      }
    }

    const targets = room.deviceStates.filter((ds) => !deviceOverrides.has(ds.deviceId));
    const effectiveTargets = targets.length > 0 ? targets : room.deviceStates;
    const desiredMap: Record<string, DesiredState> = {};
    for (const ds of effectiveTargets) {
      desiredMap[ds.deviceId] = deviceOverrides.get(ds.deviceId)?.desired ?? body.desired;
    }

    const cmd = this.enqueueControlCommand({
      scope: body.scope,
      room,
      targetDeviceStates: effectiveTargets,
      targetDesiredByDevice: desiredMap,
      overrideId,
      overrideExpiresAt: expiresAt,
      isCancellation: false,
    });

    this.appendActivity({
      scope: body.scope,
      roomId,
      category: 'COMMAND',
      severity: 'INFO',
      message: `Gửi lệnh override toàn phòng (${body.desired}, ${body.durationMinutes} phút) — trạng thái PENDING chờ ACK.`,
    });

    return cmd;
  }

  async cancelRoomOverride(
    roomId: string,
    body: OverrideCancel,
    _options?: MutationOptions,
  ): Promise<Command> {
    void _options;
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(body.scope);
    const room = store.roomStatuses.find((r) => r.roomId === roomId);
    if (!room) {
      throw new AdapterError(404, {
        code: 'ROOM_NOT_FOUND',
        message: `Không tìm thấy phòng ${roomId}.`,
        correlationId: this.nextId('mock-corr-ctrl-404'),
      });
    }
    const existing = this.activeOverrides.get(body.overrideId);
    if (!existing || existing.roomId !== roomId || existing.scope !== body.scope) {
      throw new AdapterError(404, {
        code: 'OVERRIDE_NOT_FOUND',
        message: `Không tìm thấy override ${body.overrideId} đang hiệu lực cho phòng ${roomId}.`,
        correlationId: this.nextId('mock-corr-ovr-404'),
      });
    }
    this.activeOverrides.delete(body.overrideId);

    // Đánh giá lại: giữ các override thiết bị còn hiệu lực, thiết bị còn lại về automation
    const now = Date.now();
    const desiredMap: Record<string, DesiredState> = {};
    const autoDesired: DesiredState = room.presence === 'PRESENT' ? 'ON' : 'OFF';
    for (const ds of room.deviceStates) {
      const devOvr = Array.from(this.activeOverrides.values()).find(
        (o) =>
          o.scope === body.scope &&
          o.roomId === roomId &&
          o.deviceId === ds.deviceId &&
          Date.parse(o.expiresAt) > now,
      );
      desiredMap[ds.deviceId] = devOvr ? devOvr.desired : autoDesired;
    }

    const cmd = this.enqueueControlCommand({
      scope: body.scope,
      room,
      targetDeviceStates: room.deviceStates,
      targetDesiredByDevice: desiredMap,
      overrideId: body.overrideId,
      overrideExpiresAt: null,
      isCancellation: true,
    });

    this.appendActivity({
      scope: body.scope,
      roomId,
      category: 'COMMAND',
      severity: 'INFO',
      message: `Hủy override toàn phòng (${body.overrideId}) — đánh giá lại theo lịch học & hiện diện.`,
    });

    return cmd;
  }

  async createDeviceOverride(
    roomId: string,
    deviceId: string,
    body: OverrideWrite,
    _options?: MutationOptions,
  ): Promise<Command> {
    void _options;
    this.assertAuthenticated();
    await wait(this.latencyMs);
    this.validateOverrideDuration(body.durationMinutes);

    const store = this.getScopeStore(body.scope);
    const room = store.roomStatuses.find((r) => r.roomId === roomId);
    if (!room) {
      throw new AdapterError(404, {
        code: 'ROOM_NOT_FOUND',
        message: `Không tìm thấy phòng ${roomId}.`,
        correlationId: this.nextId('mock-corr-ctrl-404'),
      });
    }
    const ds = room.deviceStates.find((d) => d.deviceId === deviceId);
    if (!ds) {
      throw new AdapterError(404, {
        code: 'DEVICE_NOT_FOUND',
        message: `Không tìm thấy thiết bị ${deviceId} trong phòng ${roomId}.`,
        correlationId: this.nextId('mock-corr-dev-404'),
      });
    }

    for (const [id, ovr] of this.activeOverrides.entries()) {
      if (ovr.scope === body.scope && ovr.roomId === roomId && ovr.deviceId === deviceId) {
        this.activeOverrides.delete(id);
      }
    }

    const overrideId = this.nextId('ovr-dev');
    const expiresAt = new Date(Date.now() + body.durationMinutes * 60 * 1000).toISOString();
    this.activeOverrides.set(overrideId, {
      overrideId,
      scope: body.scope,
      roomId,
      deviceId,
      desired: body.desired,
      expiresAt,
    });

    const cmd = this.enqueueControlCommand({
      scope: body.scope,
      room,
      targetDeviceStates: [ds],
      targetDesiredByDevice: { [deviceId]: body.desired },
      overrideId,
      overrideExpiresAt: expiresAt,
      isCancellation: false,
    });

    this.appendActivity({
      scope: body.scope,
      roomId,
      category: 'COMMAND',
      severity: 'INFO',
      message: `Gửi lệnh override thiết bị ${deviceId} (${body.desired}, ${body.durationMinutes} phút) — PENDING chờ ACK.`,
    });

    return cmd;
  }

  async cancelDeviceOverride(
    roomId: string,
    deviceId: string,
    body: OverrideCancel,
    _options?: MutationOptions,
  ): Promise<Command> {
    void _options;
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const store = this.getScopeStore(body.scope);
    const room = store.roomStatuses.find((r) => r.roomId === roomId);
    if (!room) {
      throw new AdapterError(404, {
        code: 'ROOM_NOT_FOUND',
        message: `Không tìm thấy phòng ${roomId}.`,
        correlationId: this.nextId('mock-corr-ctrl-404'),
      });
    }
    const ds = room.deviceStates.find((d) => d.deviceId === deviceId);
    if (!ds) {
      throw new AdapterError(404, {
        code: 'DEVICE_NOT_FOUND',
        message: `Không tìm thấy thiết bị ${deviceId}.`,
        correlationId: this.nextId('mock-corr-dev-404'),
      });
    }
    const existing = this.activeOverrides.get(body.overrideId);
    if (
      !existing ||
      existing.roomId !== roomId ||
      existing.deviceId !== deviceId ||
      existing.scope !== body.scope
    ) {
      throw new AdapterError(404, {
        code: 'OVERRIDE_NOT_FOUND',
        message: `Không tìm thấy override ${body.overrideId} đang hiệu lực cho thiết bị ${deviceId}.`,
        correlationId: this.nextId('mock-corr-ovr-404'),
      });
    }
    this.activeOverrides.delete(body.overrideId);

    // Đánh giá lại theo thứ tự: override phòng còn hiệu lực → automation
    const now = Date.now();
    const roomOvr = Array.from(this.activeOverrides.values()).find(
      (o) =>
        o.scope === body.scope &&
        o.roomId === roomId &&
        o.deviceId === null &&
        Date.parse(o.expiresAt) > now,
    );
    const nextDesired: DesiredState = roomOvr
      ? roomOvr.desired
      : room.presence === 'PRESENT'
        ? 'ON'
        : 'OFF';

    const cmd = this.enqueueControlCommand({
      scope: body.scope,
      room,
      targetDeviceStates: [ds],
      targetDesiredByDevice: { [deviceId]: nextDesired },
      overrideId: body.overrideId,
      overrideExpiresAt: null,
      isCancellation: true,
    });

    this.appendActivity({
      scope: body.scope,
      roomId,
      category: 'COMMAND',
      severity: 'INFO',
      message: `Hủy override thiết bị ${deviceId} (${body.overrideId}) — đánh giá lại trạng thái đích ${nextDesired}.`,
    });

    return cmd;
  }

  async getCommand(commandId: string, scope?: DataScope): Promise<Command> {
    this.assertAuthenticated();
    await wait(Math.min(this.latencyMs, 80));
    const resolvedScope = scope ?? APP_DEFAULTS.DEFAULT_SCOPE;
    const record = this.commands.get(commandId);
    if (!record || record.command.scope !== resolvedScope) {
      throw new AdapterError(404, {
        code: 'COMMAND_NOT_FOUND',
        message: `Không tìm thấy lệnh ${commandId} trong phạm vi ${resolvedScope}.`,
        correlationId: this.nextId('mock-corr-cmd-404'),
      });
    }

    if (record.command.status === 'PENDING') {
      record.pollCount += 1;
      const store = this.getScopeStore(resolvedScope);
      const room = store.roomStatuses.find((r) => r.roomId === record.command.roomId);
      const nowIso = new Date().toISOString();

      if (record.behavior === 'ack') {
        record.command.status = 'ACKNOWLEDGED';
        record.command.deadlineAt = null;
        for (const devCmd of record.command.devices) {
          const desired = record.targetDesiredByDevice[devCmd.deviceId] ?? 'OFF';
          devCmd.status = 'ACKNOWLEDGED';
          devCmd.reported = desired;
          const ds = room?.deviceStates.find((d) => d.deviceId === devCmd.deviceId);
          if (ds) {
            ds.reported = desired;
            ds.commandStatus = 'ACKNOWLEDGED';
            ds.observedAt = nowIso;
          }
        }
        if (room) this.recomputeRoomControlMode(room);
        this.appendActivity({
          scope: resolvedScope,
          roomId: record.command.roomId,
          category: 'COMMAND',
          severity: 'INFO',
          message: `Lệnh ${commandId} đã nhận ACK đầy đủ (attempt ${record.command.devices[0]?.attempt ?? 0}).`,
        });
      } else if (record.behavior === 'error') {
        record.command.status = 'ERROR';
        record.command.deadlineAt = null;
        for (const devCmd of record.command.devices) {
          devCmd.status = 'ERROR';
          const ds = room?.deviceStates.find((d) => d.deviceId === devCmd.deviceId);
          if (ds) {
            ds.commandStatus = 'ERROR';
          }
        }
        if (room) this.recomputeRoomControlMode(room);
        this.appendActivity({
          scope: resolvedScope,
          roomId: record.command.roomId,
          category: 'COMMAND',
          severity: 'ERROR',
          message: `Lệnh ${commandId} trả trạng thái ERROR từ thiết bị — giữ nguyên reported trước đó.`,
        });
      } else if (record.behavior === 'partial') {
        const hasMultiple = record.command.devices.length > 1;
        record.command.status = hasMultiple ? 'PARTIAL' : 'TIMED_OUT';
        record.command.deadlineAt = null;
        record.command.devices.forEach((devCmd, idx) => {
          const ds = room?.deviceStates.find((d) => d.deviceId === devCmd.deviceId);
          if (hasMultiple && idx === 0) {
            const desired = record.targetDesiredByDevice[devCmd.deviceId] ?? 'OFF';
            devCmd.status = 'ACKNOWLEDGED';
            devCmd.reported = desired;
            if (ds) {
              ds.reported = desired;
              ds.commandStatus = 'ACKNOWLEDGED';
              ds.observedAt = nowIso;
            }
          } else {
            devCmd.status = 'TIMED_OUT';
            devCmd.attempt = this.settings.maxRetries;
            if (ds) {
              ds.commandStatus = 'TIMED_OUT';
            }
          }
        });
        if (room) this.recomputeRoomControlMode(room);
        this.appendActivity({
          scope: resolvedScope,
          roomId: record.command.roomId,
          category: 'COMMAND',
          severity: 'WARNING',
          message: `Lệnh ${commandId} hoàn tất một phần (${record.command.status}) — có thiết bị quá hạn ACK.`,
        });
      } else if (record.behavior === 'timeout') {
        if (record.pollCount < 3) {
          const nextAttempt = Math.min(this.settings.maxRetries, record.pollCount);
          record.command.deadlineAt = new Date(
            Date.now() + this.settings.ackTimeoutSeconds * 1000,
          ).toISOString();
          for (const devCmd of record.command.devices) {
            devCmd.attempt = nextAttempt;
            devCmd.status = 'PENDING';
          }
        } else {
          record.command.status = 'TIMED_OUT';
          record.command.deadlineAt = null;
          for (const devCmd of record.command.devices) {
            devCmd.attempt = this.settings.maxRetries;
            devCmd.status = 'TIMED_OUT';
            const ds = room?.deviceStates.find((d) => d.deviceId === devCmd.deviceId);
            if (ds) {
              ds.commandStatus = 'TIMED_OUT';
            }
          }
          if (room) this.recomputeRoomControlMode(room);
          this.appendActivity({
            scope: resolvedScope,
            roomId: record.command.roomId,
            category: 'COMMAND',
            severity: 'ERROR',
            message: `Lệnh ${commandId} quá hạn ACK sau ${this.settings.maxRetries} lần retry (TIMED_OUT) — không tự đánh dấu ON/OFF.`,
          });
        }
      }
    }

    return structuredClone(record.command);
  }

  // --- 26..29 Energy ---
  private buildMockEnergyResult(
    jobId: string,
    query: ReportQuery,
    mode: MockEnergyJobMode,
  ): EnergyResult {
    const store = this.getScopeStore(query.scope);
    const targetRooms =
      query.roomIds && query.roomIds.length > 0
        ? store.classrooms.filter((c) => query.roomIds?.includes(c.roomId))
        : store.classrooms.filter((c) => c.active);

    const roomsForRows = targetRooms.length > 0 ? targetRooms : store.classrooms.slice(0, 1);

    const items: EnergyRow[] = roomsForRows.map((room, idx) => {
      const roomDevices = store.devices.filter((d) => d.roomId === room.roomId && d.active);
      const filteredDevices =
        query.deviceIds && query.deviceIds.length > 0
          ? roomDevices.filter((d) => query.deviceIds?.includes(d.deviceId))
          : roomDevices;
      const totalPowerKw =
        filteredDevices.reduce((sum, d) => sum + d.ratedPowerW, 0) / 1000 || 1.5;

      const granFactor = query.granularity === 'MONTH' ? 18 : query.granularity === 'WEEK' ? 6 : 2.5;
      const baseline =
        mode === 'zero_baseline'
          ? 0
          : Number((totalPowerKw * granFactor * (1 + idx * 0.12)).toFixed(2));

      if (mode === 'unknown') {
        return {
          from: query.from,
          to: query.to,
          roomId: room.roomId,
          deviceId: query.deviceIds?.length === 1 ? query.deviceIds[0] : null,
          values: {
            baselineKwh: baseline,
            ecoclassKwh: null,
            savedKwh: null,
            savingRatePct: null,
            coveragePct: 0,
            quality: 'UNKNOWN',
            estimated: true,
          },
        };
      }

      if (mode === 'partial' && idx === roomsForRows.length - 1) {
        return {
          from: query.from,
          to: query.to,
          roomId: room.roomId,
          deviceId: query.deviceIds?.length === 1 ? query.deviceIds[0] : null,
          values: {
            baselineKwh: baseline,
            ecoclassKwh: null,
            savedKwh: null,
            savingRatePct: null,
            coveragePct: 33.3,
            quality: 'PARTIAL',
            estimated: true,
          },
        };
      }

      if (mode === 'zero_baseline') {
        const eco = idx === 0 ? 0.45 : 0;
        return {
          from: query.from,
          to: query.to,
          roomId: room.roomId,
          deviceId: query.deviceIds?.length === 1 ? query.deviceIds[0] : null,
          values: {
            baselineKwh: 0,
            ecoclassKwh: eco,
            savedKwh: Number((0 - eco).toFixed(2)),
            savingRatePct: null,
            coveragePct: 100,
            quality: 'COMPLETE',
            estimated: true,
          },
        };
      }

      const ratio = mode === 'negative' ? 1.18 : 0.64;
      const ecoclass = Number((baseline * ratio).toFixed(2));
      const saved = Number((baseline - ecoclass).toFixed(2));
      const rate = baseline > 0 ? Number(((saved / baseline) * 100).toFixed(1)) : null;

      return {
        from: query.from,
        to: query.to,
        roomId: room.roomId,
        deviceId: query.deviceIds?.length === 1 ? query.deviceIds[0] : null,
        values: {
          baselineKwh: baseline,
          ecoclassKwh: ecoclass,
          savedKwh: saved,
          savingRatePct: rate,
          coveragePct: 100,
          quality: 'COMPLETE',
          estimated: true,
        },
      };
    });

    const totalBaseline = Number(
      items.reduce((sum, item) => sum + item.values.baselineKwh, 0).toFixed(2),
    );
    const hasUnknown = items.every((i) => i.values.quality === 'UNKNOWN');
    const hasPartial =
      !hasUnknown && items.some((i) => i.values.quality !== 'COMPLETE' || i.values.ecoclassKwh === null);

    let totals: EnergySummary;
    if (hasUnknown) {
      totals = {
        baselineKwh: totalBaseline,
        ecoclassKwh: null,
        savedKwh: null,
        savingRatePct: null,
        coveragePct: 0,
        quality: 'UNKNOWN',
        estimated: true,
      };
    } else if (hasPartial) {
      const avgCov = Number(
        (items.reduce((s, i) => s + i.values.coveragePct, 0) / Math.max(1, items.length)).toFixed(1),
      );
      totals = {
        baselineKwh: totalBaseline,
        ecoclassKwh: null,
        savedKwh: null,
        savingRatePct: null,
        coveragePct: avgCov,
        quality: 'PARTIAL',
        estimated: true,
      };
    } else {
      const totalEco = Number(
        items.reduce((sum, item) => sum + (item.values.ecoclassKwh ?? 0), 0).toFixed(2),
      );
      const totalSaved = Number((totalBaseline - totalEco).toFixed(2));
      totals = {
        baselineKwh: totalBaseline,
        ecoclassKwh: totalEco,
        savedKwh: totalSaved,
        savingRatePct:
          totalBaseline > 0 ? Number(((totalSaved / totalBaseline) * 100).toFixed(1)) : null,
        coveragePct: 100,
        quality: 'COMPLETE',
        estimated: true,
      };
    }

    return {
      jobId,
      scope: query.scope,
      from: query.from,
      to: query.to,
      timezone: 'Asia/Ho_Chi_Minh',
      totals,
      items,
      nextCursor: null,
      correlationId: this.nextId('mock-corr-energy-res'),
    };
  }

  async createEnergyReport(body: ReportQuery, _options?: MutationOptions): Promise<ReportJob> {
    void _options;
    this.assertAuthenticated();
    await wait(this.latencyMs);
    this.getScopeStore(body.scope);
    validateTimeRange(body.from, body.to);

    const rangeMs = Date.parse(body.to) - Date.parse(body.from);
    if (rangeMs > MAX_REPORT_RANGE_MS) {
      throw new AdapterError(422, {
        code: 'REPORT_RANGE_EXCEEDED',
        message: `Khoảng thời gian báo cáo tối đa là ${APP_DEFAULTS.MAX_REPORT_RANGE_DAYS} ngày (chính sách Energy Management).`,
        correlationId: this.nextId('mock-corr-energy-422'),
      });
    }

    const jobId = this.nextId('job-energy-mock');
    const job: ReportJob = {
      jobId,
      query: structuredClone(body),
      status: 'PENDING',
      createdAt: new Date().toISOString(),
      correlationId: this.nextId('mock-corr-energy-job'),
      errorCode: null,
    };

    this.reportJobs.set(jobId, {
      job,
      pollCount: 0,
      energyMode: this.energyJobMode,
      result: null,
    });

    this.appendActivity({
      scope: body.scope,
      roomId: null,
      category: 'ENERGY',
      severity: 'INFO',
      message: `Tạo yêu cầu báo cáo năng lượng mô phỏng ${jobId} (${body.granularity}).`,
    });

    return structuredClone(job);
  }

  async getEnergyReportJob(jobId: string, scope?: DataScope): Promise<ReportJob> {
    this.assertAuthenticated();
    await wait(Math.min(this.latencyMs, 80));
    const resolvedScope = scope ?? APP_DEFAULTS.DEFAULT_SCOPE;
    const rec = this.reportJobs.get(jobId);
    if (!rec || rec.job.query.scope !== resolvedScope) {
      throw new AdapterError(404, {
        code: 'REPORT_JOB_NOT_FOUND',
        message: `Không tìm thấy báo cáo ${jobId} trong phạm vi ${resolvedScope}.`,
        correlationId: this.nextId('mock-corr-job-404'),
      });
    }

    if (rec.job.status === 'PENDING' || rec.job.status === 'RUNNING') {
      rec.pollCount += 1;
      if (rec.pollCount === 1) {
        rec.job.status = 'RUNNING';
      } else if (rec.energyMode === 'failed_timeout') {
        rec.job.status = 'FAILED';
        rec.job.errorCode = 'REPORT_TIMEOUT';
      } else if (rec.energyMode === 'failed_scan_limit') {
        rec.job.status = 'FAILED';
        rec.job.errorCode = 'SCAN_LIMIT_EXCEEDED';
      } else {
        rec.job.status = 'SUCCEEDED';
        rec.job.errorCode = null;
        rec.result = this.buildMockEnergyResult(jobId, rec.job.query, rec.energyMode);
      }
    }

    return structuredClone(rec.job);
  }

  async getEnergyResult(jobId: string, query?: EnergyResultQuery): Promise<EnergyResult> {
    this.assertAuthenticated();
    await wait(Math.min(this.latencyMs, 80));
    const resolvedScope = query?.scope ?? APP_DEFAULTS.DEFAULT_SCOPE;
    const rec = this.reportJobs.get(jobId);
    if (!rec || rec.job.query.scope !== resolvedScope) {
      throw new AdapterError(404, {
        code: 'REPORT_JOB_NOT_FOUND',
        message: `Không tìm thấy báo cáo ${jobId} trong phạm vi ${resolvedScope}.`,
        correlationId: this.nextId('mock-corr-job-404'),
      });
    }
    if (rec.job.status !== 'SUCCEEDED' || !rec.result) {
      throw new AdapterError(409, {
        code: 'REPORT_NOT_READY',
        message: `Báo cáo ${jobId} chưa hoàn tất (trạng thái hiện tại: ${rec.job.status}).`,
        correlationId: this.nextId('mock-corr-job-409'),
      });
    }

    const page = paginateItems(rec.result.items, query?.cursor, query?.limit ?? 25);
    return {
      ...structuredClone(rec.result),
      items: page.items,
      nextCursor: page.nextCursor,
    };
  }

  async downloadEnergyCsv(jobId: string, scope?: DataScope): Promise<string> {
    this.assertAuthenticated();
    await wait(Math.min(this.latencyMs, 80));
    const resolvedScope = scope ?? APP_DEFAULTS.DEFAULT_SCOPE;
    const rec = this.reportJobs.get(jobId);
    if (!rec || rec.job.query.scope !== resolvedScope) {
      throw new AdapterError(404, {
        code: 'REPORT_JOB_NOT_FOUND',
        message: `Không tìm thấy báo cáo ${jobId} trong phạm vi ${resolvedScope}.`,
        correlationId: this.nextId('mock-corr-csv-404'),
      });
    }
    if (rec.job.status !== 'SUCCEEDED' || !rec.result) {
      throw new AdapterError(409, {
        code: 'REPORT_NOT_READY',
        message: `Báo cáo ${jobId} chưa sẵn sàng để xuất CSV (trạng thái: ${rec.job.status}).`,
        correlationId: this.nextId('mock-corr-csv-409'),
      });
    }
    return serializeEnergyResultToCsv(rec.result);
  }

  // --- 30..31 Activity & Alerts ---
  private filterActivities(
    query: ActivityListQuery | AlertListQuery | undefined,
    alertsOnly: boolean,
  ): Activity[] {
    const resolvedScope = query?.scope ?? APP_DEFAULTS.DEFAULT_SCOPE;
    this.getScopeStore(resolvedScope);
    if (query?.from && query?.to) {
      validateTimeRange(query.from, query.to);
    }

    const fromMs = query?.from ? Date.parse(query.from) : null;
    const toMs = query?.to ? Date.parse(query.to) : null;
    const keyword = query?.q?.trim().toLowerCase() ?? '';
    const severityFilter =
      !alertsOnly && query && 'severity' in query ? query.severity : undefined;

    return this.activities.filter((item) => {
      if (item.scope !== resolvedScope) return false;
      if (alertsOnly && item.severity !== 'WARNING' && item.severity !== 'ERROR') return false;
      if (severityFilter && item.severity !== severityFilter) return false;
      if (query?.roomId && item.roomId !== query.roomId) return false;
      if (query?.category && item.category !== query.category) return false;
      const itemMs = Date.parse(item.occurredAt);
      if (fromMs !== null && itemMs < fromMs) return false;
      if (toMs !== null && itemMs >= toMs) return false;
      if (
        keyword &&
        !item.message.toLowerCase().includes(keyword) &&
        !item.correlationId.toLowerCase().includes(keyword) &&
        !(item.roomId ?? '').toLowerCase().includes(keyword)
      ) {
        return false;
      }
      return true;
    });
  }

  async listActivity(query?: ActivityListQuery): Promise<ActivityPage> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const filtered = this.filterActivities(query, false);
    return paginateItems(filtered, query?.cursor, query?.limit ?? 10);
  }

  async listAlerts(query?: AlertListQuery): Promise<ActivityPage> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const filtered = this.filterActivities(query, true);
    return paginateItems(filtered, query?.cursor, query?.limit ?? 10);
  }

  // --- 32..36 Simulation ---
  async listScenarios(query?: ScenarioListQuery): Promise<ScenarioPage> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    return paginateItems(SIMULATION_SCENARIOS, query?.cursor, query?.limit ?? 25);
  }

  async startSimulation(
    body: SimulationStart,
    _options?: MutationOptions,
  ): Promise<SimulationRun> {
    void _options;
    this.assertAuthenticated();
    await wait(this.latencyMs);
    if (!SIMULATION_SCENARIOS.some((s) => s.scenarioId === body.scenarioId)) {
      throw new AdapterError(404, {
        code: 'SCENARIO_NOT_FOUND',
        message: `Không tìm thấy kịch bản mô phỏng ${body.scenarioId}.`,
        correlationId: this.nextId('mock-corr-sim-404'),
      });
    }
    if (!body.roomIds || body.roomIds.length === 0) {
      throw new AdapterError(422, {
        code: 'VALIDATION_ERROR',
        message: 'Phải chọn ít nhất 1 phòng học vận hành để khởi chạy phiên mô phỏng.',
        correlationId: this.nextId('mock-corr-sim-422'),
      });
    }

    const opStore = this.getScopeStore(APP_DEFAULTS.DEFAULT_SCOPE);
    const runId = this.nextId('run-mock');
    const demoScope: DataScope = `DEMO:${runId}`;
    const nowIso = new Date().toISOString();

    const mappedRooms: SimulationRun['rooms'] = [];
    const demoClassrooms: Classroom[] = [];
    const demoDevices: Device[] = [];
    const demoRoomStatuses: RoomStatus[] = [];

    for (const sourceRoomId of body.roomIds) {
      const srcRoom = opStore.classrooms.find((c) => c.roomId === sourceRoomId);
      if (!srcRoom) {
        throw new AdapterError(404, {
          code: 'ROOM_NOT_FOUND',
          message: `Phòng nguồn ${sourceRoomId} không tồn tại trong OPERATING.`,
          correlationId: this.nextId('mock-corr-sim-room-404'),
        });
      }
      const demoRoomId = `demo-${runId}-${sourceRoomId}`;
      mappedRooms.push({ sourceRoomId, roomId: demoRoomId });
      demoClassrooms.push({
        roomId: demoRoomId,
        name: `[DEMO] ${srcRoom.name}`,
        description: `Bản sao snapshot độc lập cho kịch bản ${body.scenarioId} (${body.speed}x).`,
        active: true,
        revision: 1,
      });

      const srcDevices = opStore.devices.filter((d) => d.roomId === sourceRoomId && d.active);
      const devStates: DeviceState[] = [];
      for (const dev of srcDevices) {
        const demoDevId = `demo-${dev.deviceId}`;
        demoDevices.push({
          ...dev,
          deviceId: demoDevId,
          roomId: demoRoomId,
          revision: 1,
        });
        const initialState: ResourceState = body.scenarioId === 'offline' ? 'UNKNOWN' : 'ON';
        devStates.push({
          deviceId: demoDevId,
          desired: body.scenarioId === 'offline' ? 'OFF' : 'ON',
          reported: initialState,
          connection: body.scenarioId === 'offline' ? 'OFFLINE' : 'ONLINE',
          commandStatus: body.scenarioId === 'offline' ? null : 'ACKNOWLEDGED',
          observedAt: body.scenarioId === 'offline' ? null : nowIso,
          generation: 1,
        });
      }

      demoRoomStatuses.push({
        roomId: demoRoomId,
        scope: demoScope,
        connection: body.scenarioId === 'offline' ? 'OFFLINE' : 'ONLINE',
        presence: body.scenarioId === 'offline' ? 'UNKNOWN' : 'PRESENT',
        controlMode: body.scenarioId === 'offline' ? 'SCHEDULE_FALLBACK' : 'AUTOMATIC',
        deviceStates: devStates,
        warningCodes: body.scenarioId === 'offline' ? ['SENSOR_OFFLINE_FALLBACK'] : [],
      });
    }

    this.scopes.set(demoScope, {
      scope: demoScope,
      classrooms: demoClassrooms,
      devices: demoDevices,
      schedules: [
        {
          scheduleId: this.nextId('sch-demo'),
          roomId: demoClassrooms[0].roomId,
          scope: demoScope,
          revision: 1,
          schedule: {
            name: `Snapshot lịch kịch bản ${body.scenarioId}`,
            enabled: true,
            kind: 'ONE_TIME',
            startsAt: nowIso,
            endsAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
          },
        },
      ],
      roomStatuses: demoRoomStatuses,
      startedAt: nowIso,
    });

    const run: SimulationRun = {
      runId,
      scope: demoScope,
      scenarioId: body.scenarioId,
      speed: body.speed,
      state: 'PENDING',
      simulatedAt: nowIso,
      correlationId: this.nextId('mock-corr-sim-run'),
      rooms: mappedRooms,
    };

    this.simulationRuns.set(runId, {
      run,
      pollCount: 0,
      realStartedAtMs: Date.now(),
      simBaseMs: Date.parse(nowIso),
    });

    this.appendActivity({
      scope: demoScope,
      roomId: null,
      category: 'SIMULATION',
      severity: 'INFO',
      message: `Khởi tạo phiên mô phỏng cục bộ ${runId} (kịch bản ${body.scenarioId}, tốc độ ${body.speed}x).`,
    });

    return structuredClone(run);
  }

  async getSimulationRun(runId: string): Promise<SimulationRun> {
    this.assertAuthenticated();
    await wait(Math.min(this.latencyMs, 70));
    const entry = this.simulationRuns.get(runId);
    if (!entry) {
      throw new AdapterError(404, {
        code: 'SIMULATION_RUN_NOT_FOUND',
        message: `Không tìm thấy phiên mô phỏng ${runId}.`,
        correlationId: this.nextId('mock-corr-sim-404'),
      });
    }

    entry.pollCount += 1;
    if (entry.run.state === 'PENDING') {
      entry.run.state = 'RUNNING';
    } else if (entry.run.state === 'STOPPING') {
      entry.run.state = 'STOPPED';
    }

    if (entry.run.state === 'RUNNING') {
      const elapsedRealMs = Date.now() - entry.realStartedAtMs;
      const simulatedMs = entry.simBaseMs + elapsedRealMs * entry.run.speed;
      entry.run.simulatedAt = new Date(simulatedMs).toISOString();
    }

    return structuredClone(entry.run);
  }

  async stopSimulationRun(runId: string, _options?: MutationOptions): Promise<SimulationRun> {
    void _options;
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const entry = this.simulationRuns.get(runId);
    if (!entry) {
      throw new AdapterError(404, {
        code: 'SIMULATION_RUN_NOT_FOUND',
        message: `Không tìm thấy phiên mô phỏng ${runId}.`,
        correlationId: this.nextId('mock-corr-sim-404'),
      });
    }
    entry.run.state = 'STOPPING';
    this.appendActivity({
      scope: entry.run.scope,
      roomId: null,
      category: 'SIMULATION',
      severity: 'WARNING',
      message: `Yêu cầu dừng phiên mô phỏng ${runId} và vô hiệu hóa stream epoch.`,
    });
    return structuredClone(entry.run);
  }

  async setSimulationPresence(
    runId: string,
    body: SimulationPresence,
    _options?: MutationOptions,
  ): Promise<SimulationRun> {
    void _options;
    this.assertAuthenticated();
    await wait(this.latencyMs);
    const entry = this.simulationRuns.get(runId);
    if (!entry) {
      throw new AdapterError(404, {
        code: 'SIMULATION_RUN_NOT_FOUND',
        message: `Không tìm thấy phiên mô phỏng ${runId}.`,
        correlationId: this.nextId('mock-corr-sim-404'),
      });
    }
    if (entry.run.state === 'STOPPED' || entry.run.state === 'FAILED') {
      throw new AdapterError(409, {
        code: 'SIMULATION_NOT_RUNNING',
        message: `Phiên mô phỏng ${runId} đã dừng, không thể cập nhật hiện diện.`,
        correlationId: this.nextId('mock-corr-sim-409'),
      });
    }

    const store = this.getScopeStore(entry.run.scope);
    const room = store.roomStatuses.find((r) => r.roomId === body.roomId);
    if (!room) {
      throw new AdapterError(404, {
        code: 'ROOM_NOT_FOUND',
        message: `Không tìm thấy phòng mô phỏng ${body.roomId} trong phiên ${runId}.`,
        correlationId: this.nextId('mock-corr-sim-room-404'),
      });
    }

    room.connection = 'ONLINE';
    room.presence = body.present ? 'PRESENT' : 'ABSENT';
    room.controlMode = 'AUTOMATIC';
    room.warningCodes = room.warningCodes.filter((c) => c !== 'SENSOR_OFFLINE_FALLBACK');

    const nowIso = new Date().toISOString();
    const nextState: DesiredState = body.present ? 'ON' : 'OFF';
    for (const ds of room.deviceStates) {
      ds.connection = 'ONLINE';
      ds.desired = nextState;
      ds.reported = nextState;
      ds.commandStatus = 'ACKNOWLEDGED';
      ds.observedAt = nowIso;
      ds.generation += 1;
    }

    this.appendActivity({
      scope: entry.run.scope,
      roomId: body.roomId,
      category: 'PRESENCE',
      severity: 'INFO',
      message: `Điều chỉnh hiện diện mô phỏng tại ${body.roomId}: ${body.present ? 'CÓ NGƯỜI (PRESENT)' : 'VẮNG MẶT (ABSENT)'} → thiết bị ${nextState}.`,
    });

    if (entry.run.state === 'PENDING') {
      entry.run.state = 'RUNNING';
    }
    return structuredClone(entry.run);
  }

  // --- 37..38 Settings ---
  async getSettings(): Promise<Settings> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    return structuredClone(this.settings);
  }

  async updateSettings(body: SettingsUpdate): Promise<Settings> {
    this.assertAuthenticated();
    await wait(this.latencyMs);
    if (this.settings.revision !== body.expectedRevision) {
      throw new AdapterError(409, {
        code: 'REVISION_CONFLICT',
        message: `Xung đột revision cấu hình (hiện tại ${this.settings.revision}, yêu cầu ${body.expectedRevision}).`,
        correlationId: this.nextId('mock-corr-set-409'),
      });
    }

    if (body.absenceGraceMinutes !== undefined) {
      if (!Number.isInteger(body.absenceGraceMinutes) || body.absenceGraceMinutes < 0) {
        throw new AdapterError(422, {
          code: 'VALIDATION_ERROR',
          message: 'Thời gian chờ vắng mặt (absenceGraceMinutes) phải là số nguyên >= 0 phút.',
          correlationId: this.nextId('mock-corr-set-422'),
        });
      }
      this.settings.absenceGraceMinutes = body.absenceGraceMinutes;
    }

    if (body.defaultOverrideMinutes !== undefined) {
      if (
        !Number.isInteger(body.defaultOverrideMinutes) ||
        body.defaultOverrideMinutes < APP_DEFAULTS.OVERRIDE_MIN_MINUTES ||
        body.defaultOverrideMinutes > APP_DEFAULTS.OVERRIDE_MAX_MINUTES
      ) {
        throw new AdapterError(422, {
          code: 'VALIDATION_ERROR',
          message: `Thời lượng override mặc định phải là số nguyên từ ${APP_DEFAULTS.OVERRIDE_MIN_MINUTES} đến ${APP_DEFAULTS.OVERRIDE_MAX_MINUTES} phút.`,
          correlationId: this.nextId('mock-corr-set-422'),
        });
      }
      this.settings.defaultOverrideMinutes = body.defaultOverrideMinutes;
    }

    this.settings.revision += 1;

    this.appendActivity({
      scope: APP_DEFAULTS.DEFAULT_SCOPE,
      roomId: null,
      category: 'SETTINGS',
      severity: 'INFO',
      message: `Cập nhật cấu hình vận hành (revision ${this.settings.revision}): grace=${this.settings.absenceGraceMinutes} phút, override=${this.settings.defaultOverrideMinutes} phút.`,
    });

    return structuredClone(this.settings);
  }
}
