import { APP_DEFAULTS } from '../config/env';
import type {
  ClassroomListQuery,
  ClassroomPage,
  Dashboard,
  DashboardQuery,
  DataScope,
  EnergyResult,
  RoomStatus,
} from '../types/contract';
import {
  AdapterError,
  type EcoClassApiAdapter,
  type MockScenarioId,
} from './apiAdapter';
import { buildDemoBundle, buildOperatingBundle, type MockScopeBundle } from './mockFixtures';

export interface MockAdapterOptions {
  initialScenario?: MockScenarioId;
  /** Độ trễ mô phỏng (ms), mặc định 180ms để thấy trạng thái tải mượt; truyền 0 trong unit test */
  latencyMs?: number;
}

function wait(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => window.setTimeout(resolve, ms));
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
}

/**
 * Adapter Mock Mode chạy độc lập tại local (Phase 07), hoàn toàn không gọi AWS.
 * Tách biệt rõ dữ liệu OPERATING và DEMO:<runId> theo contract.
 */
export class MockApiAdapter implements EcoClassApiAdapter {
  readonly mode = 'mock' as const;
  private scenario: MockScenarioId;
  private readonly latencyMs: number;

  constructor(options?: MockAdapterOptions) {
    this.scenario = options?.initialScenario ?? 'operating_complete';
    this.latencyMs = options?.latencyMs ?? 180;
  }

  setMockScenario(scenario: MockScenarioId): void {
    this.scenario = scenario;
  }

  getMockScenario(): MockScenarioId {
    return this.scenario;
  }

  private resolveBundle(scope?: DataScope): MockScopeBundle {
    const resolvedScope = scope ?? APP_DEFAULTS.DEFAULT_SCOPE;

    if (this.scenario === 'operating_error' && resolvedScope === APP_DEFAULTS.DEFAULT_SCOPE) {
      throw new AdapterError(503, {
        code: 'UPSTREAM_UNAVAILABLE',
        message: 'Mô phỏng lỗi dịch vụ: không thể đọc tổng hợp năng lượng từ nguồn dữ liệu.',
        correlationId: 'mock-corr-err-503-p07',
      });
    }

    if (resolvedScope.startsWith('DEMO:')) {
      if (resolvedScope !== APP_DEFAULTS.DEMO_SAMPLE_SCOPE) {
        throw new AdapterError(404, {
          code: 'SIMULATION_RUN_NOT_FOUND',
          message: `Không tìm thấy phiên mô phỏng ${resolvedScope} trong dữ liệu fixture.`,
          correlationId: 'mock-corr-demo-404',
        });
      }
      return buildDemoBundle(resolvedScope);
    }

    if (resolvedScope !== APP_DEFAULTS.DEFAULT_SCOPE) {
      throw new AdapterError(400, {
        code: 'INVALID_SCOPE',
        message: `Phạm vi dữ liệu không hợp lệ: ${resolvedScope}.`,
        correlationId: 'mock-corr-bad-scope',
      });
    }

    const safeScenario =
      this.scenario === 'operating_error' ? 'operating_complete' : this.scenario;
    return buildOperatingBundle(safeScenario);
  }

  async getDashboard(query?: DashboardQuery): Promise<Dashboard> {
    validateTimeRange(query?.from, query?.to);
    await wait(this.latencyMs);
    const bundle = this.resolveBundle(query?.scope);
    return structuredClone(bundle.dashboard);
  }

  async listClassrooms(query?: ClassroomListQuery): Promise<ClassroomPage> {
    await wait(this.latencyMs);
    const bundle = this.resolveBundle(query?.scope);
    return {
      items: structuredClone(bundle.classrooms),
      nextCursor: null,
    };
  }

  async getRoomStatus(roomId: string, scope?: DataScope): Promise<RoomStatus> {
    await wait(this.latencyMs);
    const bundle = this.resolveBundle(scope);
    const found = bundle.dashboard.rooms.find((r) => r.roomId === roomId);
    if (!found) {
      throw new AdapterError(404, {
        code: 'ROOM_NOT_FOUND',
        message: `Không tìm thấy phòng ${roomId} trong phạm vi ${bundle.scope}.`,
        correlationId: 'mock-corr-room-404',
      });
    }
    return structuredClone(found);
  }

  async getComparisonSeries(query?: DashboardQuery): Promise<EnergyResult | null> {
    validateTimeRange(query?.from, query?.to);
    await wait(Math.min(this.latencyMs, 60));
    const bundle = this.resolveBundle(query?.scope);
    return structuredClone(bundle.comparisonSeries);
  }
}
