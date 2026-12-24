import { APP_DEFAULTS } from '../config/env';
import type {
  Activity,
  Device,
  Scenario,
  Schedule,
  Settings,
} from '../types/contract';

/**
 * Thông tin đăng nhập giả lập CHỈ DÙNG CHO MOCK MODE (Phase 08).
 * KHÔNG phải tài khoản quản trị AWS thật và KHÔNG phải cơ chế bảo mật vận hành.
 */
export const MOCK_LOCAL_CREDENTIALS = {
  username: 'admin-mock',
  password: 'ecoclass-mock-2026',
} as const;

export const INITIAL_SETTINGS: Settings = {
  absenceGraceMinutes: APP_DEFAULTS.ABSENCE_GRACE_MINUTES,
  frontendPollingSeconds: APP_DEFAULTS.FRONTEND_POLLING_SECONDS,
  defaultOverrideMinutes: APP_DEFAULTS.DEFAULT_OVERRIDE_MINUTES,
  sensorHeartbeatSeconds: APP_DEFAULTS.SENSOR_HEARTBEAT_SECONDS,
  offlineThresholdSeconds: APP_DEFAULTS.OFFLINE_THRESHOLD_SECONDS,
  ackTimeoutSeconds: APP_DEFAULTS.ACK_TIMEOUT_SECONDS,
  maxRetries: APP_DEFAULTS.MAX_RETRIES,
  adminSessionHours: 8,
  scheduledEvaluationMinutes: 1,
  displayTimezone: 'Asia/Ho_Chi_Minh',
  storageTimezone: 'UTC',
  revision: 1,
};

export const INITIAL_OPERATING_DEVICES: Device[] = [
  {
    deviceId: 'dev-p101-ac',
    roomId: 'sample-room-01',
    name: 'Điều hòa trung tâm P101',
    ratedPowerW: 1800,
    active: true,
    revision: 2,
  },
  {
    deviceId: 'dev-p101-light',
    roomId: 'sample-room-01',
    name: 'Cụm đèn LED giảng đường P101',
    ratedPowerW: 360,
    active: true,
    revision: 1,
  },
  {
    deviceId: 'dev-p204-ac',
    roomId: 'sample-room-02',
    name: 'Điều hòa phòng thực hành P204',
    ratedPowerW: 1500,
    active: true,
    revision: 2,
  },
  {
    deviceId: 'dev-p204-proj',
    roomId: 'sample-room-02',
    name: 'Máy chiếu trình chiếu P204',
    ratedPowerW: 320,
    active: true,
    revision: 1,
  },
  {
    deviceId: 'dev-p302-ac',
    roomId: 'sample-room-03',
    name: 'Điều hòa phòng chuyên đề P302',
    ratedPowerW: 1200,
    active: true,
    revision: 1,
  },
  {
    deviceId: 'dev-p302-light',
    roomId: 'sample-room-03',
    name: 'Đèn chiếu sáng P302',
    ratedPowerW: 240,
    active: true,
    revision: 2,
  },
];

export const INITIAL_DEMO_DEVICES: Device[] = [
  {
    deviceId: 'demo-a1-ac',
    roomId: 'demo-room-01',
    name: 'Điều hòa mô phỏng DEMO-A1',
    ratedPowerW: 1800,
    active: true,
    revision: 1,
  },
  {
    deviceId: 'demo-a1-light',
    roomId: 'demo-room-01',
    name: 'Đèn LED mô phỏng DEMO-A1',
    ratedPowerW: 300,
    active: true,
    revision: 1,
  },
  {
    deviceId: 'demo-b2-ac',
    roomId: 'demo-room-02',
    name: 'Điều hòa mô phỏng DEMO-B2',
    ratedPowerW: 1500,
    active: true,
    revision: 1,
  },
];

export const INITIAL_OPERATING_SCHEDULES: Schedule[] = [
  {
    scheduleId: 'sch-p101-weekly-01',
    roomId: 'sample-room-01',
    scope: 'OPERATING',
    revision: 2,
    schedule: {
      name: 'Điện toán đám mây — Ca sáng T2/T4/T6',
      enabled: true,
      kind: 'WEEKLY',
      startDate: '2026-12-01',
      throughDate: '2027-01-31',
      weekdays: ['MON', 'WED', 'FRI'],
      startTime: '07:30',
      endTime: '11:00',
      endDayOffset: 0,
      timeZone: 'Asia/Ho_Chi_Minh',
    },
  },
  {
    scheduleId: 'sch-p204-weekly-02',
    roomId: 'sample-room-02',
    scope: 'OPERATING',
    revision: 1,
    schedule: {
      name: 'Thực hành IoT — Ca chiều T3/T5',
      enabled: true,
      kind: 'WEEKLY',
      startDate: '2026-12-01',
      throughDate: '2027-01-31',
      weekdays: ['TUE', 'THU'],
      startTime: '13:30',
      endTime: '17:00',
      endDayOffset: 0,
      timeZone: 'Asia/Ho_Chi_Minh',
    },
  },
  {
    scheduleId: 'sch-p302-onetime-03',
    roomId: 'sample-room-03',
    scope: 'OPERATING',
    revision: 1,
    schedule: {
      name: 'Hội thảo chuyên đề Cloud Architecture',
      enabled: true,
      kind: 'ONE_TIME',
      startsAt: '2026-12-24T01:00:00.000Z', // 08:00 VN
      endsAt: '2026-12-24T04:30:00.000Z', // 11:30 VN
    },
  },
  {
    scheduleId: 'sch-p302-overnight-04',
    roomId: 'sample-room-03',
    scope: 'OPERATING',
    revision: 1,
    schedule: {
      name: 'Trực phòng thử nghiệm qua ngày (T6 → T7)',
      enabled: true,
      kind: 'WEEKLY',
      startDate: '2026-12-01',
      throughDate: '2027-01-31',
      weekdays: ['FRI'],
      startTime: '22:00',
      endTime: '01:30',
      endDayOffset: 1,
      timeZone: 'Asia/Ho_Chi_Minh',
    },
  },
];

export const INITIAL_DEMO_SCHEDULES: Schedule[] = [
  {
    scheduleId: 'sch-demo-a1-01',
    roomId: 'demo-room-01',
    scope: APP_DEFAULTS.DEMO_SAMPLE_SCOPE,
    revision: 1,
    schedule: {
      name: 'Snapshot kịch bản Vắng/Quay lại (10x)',
      enabled: true,
      kind: 'ONE_TIME',
      startsAt: '2026-12-18T02:00:00.000Z',
      endsAt: '2026-12-18T06:00:00.000Z',
    },
  },
  {
    scheduleId: 'sch-demo-b2-02',
    roomId: 'demo-room-02',
    scope: APP_DEFAULTS.DEMO_SAMPLE_SCOPE,
    revision: 1,
    schedule: {
      name: 'Snapshot kịch bản Dự phòng lịch khi Offline',
      enabled: true,
      kind: 'ONE_TIME',
      startsAt: '2026-12-18T02:00:00.000Z',
      endsAt: '2026-12-18T06:00:00.000Z',
    },
  },
];

export const SIMULATION_SCENARIOS: Scenario[] = [
  {
    scenarioId: 'normal',
    name: 'Normal — Lịch học & Hiện diện bình thường',
    description:
      'Kiểm chứng luồng tự động bật thiết bị khi có lịch học + có người và tắt ngay khi kết thúc lịch học.',
  },
  {
    scenarioId: 'absence',
    name: 'Absence — Vắng mặt & Quay lại (Grace Period)',
    description:
      'Phòng đang có người chuyển sang vắng mặt: đếm thời gian chờ (mặc định 5 phút), tự hủy lệnh tắt nếu có người quay lại kịp thời.',
  },
  {
    scenarioId: 'offline',
    name: 'Offline — Mất kết nối cảm biến & Schedule Fallback',
    description:
      'Giả lập cảm biến ngưng heartbeat quá ngưỡng 60 giây, chuyển chế độ SCHEDULE_FALLBACK và phát cảnh báo mất kết nối.',
  },
];

export const INITIAL_ACTIVITIES: Activity[] = [
  {
    eventId: 'evt-mock-001',
    scope: 'OPERATING',
    roomId: 'sample-room-01',
    occurredAt: '2026-12-24T05:15:00.000Z',
    category: 'PRESENCE',
    severity: 'INFO',
    message: 'Phòng P101 phát hiện có người (PRESENT) trong khung giờ lịch học — duy trì chế độ tự động.',
    correlationId: 'mock-corr-act-001',
  },
  {
    eventId: 'evt-mock-002',
    scope: 'OPERATING',
    roomId: 'sample-room-02',
    occurredAt: '2026-12-24T05:12:30.000Z',
    category: 'COMMAND',
    severity: 'WARNING',
    message: 'Lệnh tắt điều hòa dev-p204-ac đang ở trạng thái PENDING, chờ phản hồi ACK từ thiết bị.',
    correlationId: 'mock-corr-act-002',
  },
  {
    eventId: 'evt-mock-003',
    scope: 'OPERATING',
    roomId: 'sample-room-03',
    occurredAt: '2026-12-24T05:05:10.000Z',
    category: 'COMMAND',
    severity: 'INFO',
    message: 'Kích hoạt Manual Override cho đèn dev-p302-light (ON, thời hạn 30 phút).',
    correlationId: 'mock-corr-act-003',
  },
  {
    eventId: 'evt-mock-004',
    scope: 'OPERATING',
    roomId: 'sample-room-03',
    occurredAt: '2026-12-24T04:45:00.000Z',
    category: 'SYSTEM',
    severity: 'ERROR',
    message: 'Mất heartbeat cảm biến quá ngưỡng 60 giây tại P302 trong kỳ trước — đã chuyển sang SCHEDULE_FALLBACK.',
    correlationId: 'mock-corr-act-004',
  },
  {
    eventId: 'evt-mock-005',
    scope: 'OPERATING',
    roomId: 'sample-room-01',
    occurredAt: '2026-12-24T04:10:00.000Z',
    category: 'SCHEDULE',
    severity: 'INFO',
    message: 'Đánh giá lịch học định kỳ: 2 phòng đang trong khung giờ học có lịch kích hoạt.',
    correlationId: 'mock-corr-act-005',
  },
  {
    eventId: 'evt-mock-006',
    scope: 'OPERATING',
    roomId: null,
    occurredAt: '2026-12-24T03:30:00.000Z',
    category: 'ENERGY',
    severity: 'INFO',
    message: 'Hoàn tất tổng hợp năng lượng ước tính kỳ sáng (chất lượng COMPLETE, độ phủ 100%).',
    correlationId: 'mock-corr-act-006',
  },
  {
    eventId: 'evt-mock-007',
    scope: 'OPERATING',
    roomId: null,
    occurredAt: '2026-12-24T02:55:00.000Z',
    category: 'SETTINGS',
    severity: 'INFO',
    message: 'Đọc cấu hình vận hành mặc định: absenceGraceMinutes=5, defaultOverrideMinutes=30.',
    correlationId: 'mock-corr-act-007',
  },
  {
    eventId: 'evt-mock-008',
    scope: 'OPERATING',
    roomId: null,
    occurredAt: '2026-12-24T02:00:00.000Z',
    category: 'AUTH',
    severity: 'WARNING',
    message: 'Phiên đăng nhập mô phỏng trước đó hết hạn sau 8 giờ và đã bị thu hồi.',
    correlationId: 'mock-corr-act-008',
  },
  {
    eventId: 'evt-mock-009',
    scope: 'OPERATING',
    roomId: 'sample-room-02',
    occurredAt: '2026-12-24T01:40:00.000Z',
    category: 'COMMAND',
    severity: 'ERROR',
    message: 'Lệnh điều khiển dev-p204-proj quá hạn chờ ACK sau 2 lần retry (TIMED_OUT).',
    correlationId: 'mock-corr-act-009',
  },
  {
    eventId: 'evt-mock-demo-001',
    scope: APP_DEFAULTS.DEMO_SAMPLE_SCOPE,
    roomId: 'demo-room-01',
    occurredAt: '2026-12-18T05:18:00.000Z',
    category: 'SIMULATION',
    severity: 'INFO',
    message: 'Phiên mô phỏng DEMO:run-demo-01 chạy tốc độ 10x: phòng DEMO-A1 chuyển trạng thái Vắng mặt.',
    correlationId: 'mock-corr-demo-act-001',
  },
  {
    eventId: 'evt-mock-demo-002',
    scope: APP_DEFAULTS.DEMO_SAMPLE_SCOPE,
    roomId: 'demo-room-02',
    occurredAt: '2026-12-18T05:10:00.000Z',
    category: 'SYSTEM',
    severity: 'WARNING',
    message: 'Cảm biến DEMO-B2 mất kết nối trong kịch bản Offline — kích hoạt SCHEDULE_FALLBACK.',
    correlationId: 'mock-corr-demo-act-002',
  },
];
