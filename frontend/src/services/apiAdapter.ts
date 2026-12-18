import type { ApiMode } from '../config/env';
import type {
  ApiError,
  ClassroomListQuery,
  ClassroomPage,
  Dashboard,
  DashboardQuery,
  DataScope,
  EnergyResult,
  RoomStatus,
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

/**
 * Interface adapter dùng chung cho Mock Mode và AWS Mode.
 * Chỉ ánh xạ theo OpenAPI Contract hiện hành, giữ nguyên ranh giới scope OPERATING và DEMO:<runId>.
 */
export interface EcoClassApiAdapter {
  readonly mode: ApiMode;
  getDashboard(query?: DashboardQuery): Promise<Dashboard>;
  listClassrooms(query?: ClassroomListQuery): Promise<ClassroomPage>;
  getRoomStatus(roomId: string, scope?: DataScope): Promise<RoomStatus>;
  /**
   * Trả về chuỗi EnergyRow cùng cấu trúc EnergyResult (OpenAPI) cho biểu đồ so sánh.
   * Ở Mock Mode dùng dữ liệu fixture đồng bộ với Dashboard; ở AWS Mode Phase 09 sẽ nối với luồng async Energy Report.
   */
  getComparisonSeries(query?: DashboardQuery): Promise<EnergyResult | null>;
  /** Chỉ khả dụng trong Mock Mode để chuyển kịch bản kiểm thử UI Phase 07 */
  setMockScenario?(scenario: MockScenarioId): void;
  getMockScenario?(): MockScenarioId;
}
