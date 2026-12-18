import { APP_DEFAULTS } from '../config/env';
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
import { AdapterError, type EcoClassApiAdapter } from './apiAdapter';

export interface AwsAdapterOptions {
  baseUrl: string;
  fetchImpl?: typeof fetch;
}

/**
 * Adapter AWS Mode bám sát OpenAPI Contract và chính sách bảo mật Phase 04–06:
 * - Gửi cookie session bằng `credentials: 'include'`, không thay đổi cơ chế Cookie/Origin/CSRF backend.
 * - TUYỆT ĐỐI KHÔNG tự động fallback sang Mock Mode khi chưa cấu hình URL, lỗi mạng hoặc API trả lỗi.
 * - Tích hợp đầy đủ phiên đăng nhập & màn hình nghiệp vụ AWS thực hiện ở Phase 09.
 */
export class AwsApiAdapter implements EcoClassApiAdapter {
  readonly mode = 'aws' as const;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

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

  private async requestJson<T>(path: string, params?: Record<string, string | number | undefined>): Promise<T> {
    this.assertConfigured();

    const url = new URL(`${this.baseUrl}${path}`);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== '') {
          url.searchParams.set(key, String(value));
        }
      }
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url.toString(), {
        method: 'GET',
        credentials: 'include',
        headers: {
          Accept: 'application/json',
        },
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

    return (await response.json()) as T;
  }

  async getDashboard(query?: DashboardQuery): Promise<Dashboard> {
    return this.requestJson<Dashboard>('/dashboard', {
      scope: query?.scope ?? APP_DEFAULTS.DEFAULT_SCOPE,
      from: query?.from,
      to: query?.to,
    });
  }

  async listClassrooms(query?: ClassroomListQuery): Promise<ClassroomPage> {
    return this.requestJson<ClassroomPage>('/classrooms', {
      scope: query?.scope ?? APP_DEFAULTS.DEFAULT_SCOPE,
      cursor: query?.cursor,
      limit: query?.limit,
    });
  }

  async getRoomStatus(roomId: string, scope?: DataScope): Promise<RoomStatus> {
    return this.requestJson<RoomStatus>(`/classrooms/${encodeURIComponent(roomId)}/status`, {
      scope: scope ?? APP_DEFAULTS.DEFAULT_SCOPE,
    });
  }

  /**
   * Theo chính sách Phase 06, Dashboard polling không tự kích hoạt truy vấn Athena.
   * Ở AWS Mode (Phase 09), chuỗi chi tiết được lấy qua luồng Energy Report có kiểm soát.
   */
  async getComparisonSeries(_query?: DashboardQuery): Promise<EnergyResult | null> {
    void _query;
    this.assertConfigured();
    return null;
  }
}
