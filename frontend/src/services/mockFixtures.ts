import { APP_DEFAULTS } from '../config/env';
import type {
  Classroom,
  Dashboard,
  DataScope,
  EnergyResult,
  RoomStatus,
} from '../types/contract';
import type { MockScenarioId } from './apiAdapter';

export interface MockScopeBundle {
  scope: DataScope;
  classrooms: Classroom[];
  dashboard: Dashboard;
  comparisonSeries: EnergyResult;
}

export const MOCK_SCENARIO_OPTIONS: ReadonlyArray<{
  id: MockScenarioId;
  label: string;
  description: string;
}> = [
  {
    id: 'operating_complete',
    label: 'COMPLETE — Tiết kiệm dương',
    description: '3 phòng hoạt động đầy đủ dữ liệu (coverage 100%), có thiết bị ON/OFF và lệnh Pending.',
  },
  {
    id: 'operating_partial',
    label: 'PARTIAL — Thiếu dữ liệu & Offline',
    description: 'Một phòng mất kết nối cảm biến (SCHEDULE_FALLBACK), coverage 66.7%, EcoClass/Saved/Rate là null (N/A).',
  },
  {
    id: 'operating_unknown',
    label: 'UNKNOWN — Chưa có telemetry',
    description: 'Có lịch học & công suất snapshot nên Baseline > 0, nhưng coverage 0% và EcoClass/Saved/Rate là null (N/A).',
  },
  {
    id: 'operating_negative',
    label: 'COMPLETE — Tiêu thụ vượt Baseline (âm)',
    description: 'Manual Override bật thiết bị ngoài lịch khiến EcoClass > Baseline, giữ nguyên dấu âm ở Saved và Saving Rate.',
  },
  {
    id: 'operating_zero_baseline',
    label: 'COMPLETE — Baseline = 0 (Rate N/A)',
    description: 'Không có lịch học (Baseline 0.00 kWh), có tiêu thụ thủ công nên Saved âm và tỷ lệ tiết kiệm là N/A.',
  },
  {
    id: 'operating_empty',
    label: 'Trạng thái rỗng (Empty)',
    description: 'Chưa có phòng học hoạt động trong phạm vi đã chọn.',
  },
  {
    id: 'operating_error',
    label: 'Trạng thái lỗi (Error)',
    description: 'Mô phỏng phản hồi lỗi chuẩn OpenAPI (code + message + correlationId).',
  },
];

// Danh sách phòng tách biệt hoàn toàn giữa OPERATING và DEMO
export const OPERATING_CLASSROOMS: Classroom[] = [
  {
    roomId: 'sample-room-01',
    name: 'P101 — Giảng đường A1',
    description: 'Phòng lý thuyết 60 chỗ, hệ thống đèn LED và điều hòa trung tâm.',
    active: true,
    revision: 4,
  },
  {
    roomId: 'sample-room-02',
    name: 'P204 — Phòng thực hành IoT',
    description: 'Phòng máy thực hành 40 chỗ, gắn cảm biến hiện diện mô phỏng.',
    active: true,
    revision: 3,
  },
  {
    roomId: 'sample-room-03',
    name: 'P302 — Phòng chuyên đề Cloud',
    description: 'Phòng học nhóm 35 chỗ, máy chiếu và hai cụm đèn chiếu sáng.',
    active: true,
    revision: 2,
  },
];

export const DEMO_CLASSROOMS: Classroom[] = [
  {
    roomId: 'demo-room-01',
    name: 'DEMO-A1 — Kịch bản Vắng/Quay lại (10x)',
    description: 'Bản sao snapshot độc lập cho phiên demo tăng tốc, tách hoàn toàn khỏi OPERATING.',
    active: true,
    revision: 1,
  },
  {
    roomId: 'demo-room-02',
    name: 'DEMO-B2 — Kịch bản Mất kết nối cảm biến',
    description: 'Bản sao snapshot kiểm thử cơ chế Schedule Fallback khi cảm biến offline.',
    active: true,
    revision: 1,
  },
];

const OPERATING_AS_OF = '2026-12-18T08:15:00.000Z'; // 15:15:00 Asia/Ho_Chi_Minh
const OPERATING_FROM = '2026-12-17T17:00:00.000Z'; // 00:00:00 Asia/Ho_Chi_Minh ngày 18/12/2026

const DEMO_STARTED_AT = '2026-12-18T02:00:00.000Z'; // 09:00:00 Asia/Ho_Chi_Minh
const DEMO_SIMULATED_AT = '2026-12-18T05:20:00.000Z'; // 12:20:00 Asia/Ho_Chi_Minh

/** Tạo dữ liệu fixture hoàn chỉnh cho phạm vi OPERATING theo từng kịch bản kiểm thử */
export function buildOperatingBundle(scenario: Exclude<MockScenarioId, 'operating_error'>): MockScopeBundle {
  const scope: DataScope = APP_DEFAULTS.DEFAULT_SCOPE;

  if (scenario === 'operating_empty') {
    return {
      scope,
      classrooms: [],
      dashboard: {
        scope,
        asOf: OPERATING_AS_OF,
        rooms: [],
        energy: {
          baselineKwh: 0,
          ecoclassKwh: null,
          savedKwh: null,
          savingRatePct: null,
          coveragePct: 0,
          quality: 'UNKNOWN',
          estimated: true,
        },
        correlationId: 'mock-corr-op-empty-001',
      },
      comparisonSeries: {
        jobId: 'mock-job-op-empty',
        scope,
        from: OPERATING_FROM,
        to: OPERATING_AS_OF,
        timezone: 'Asia/Ho_Chi_Minh',
        totals: {
          baselineKwh: 0,
          ecoclassKwh: null,
          savedKwh: null,
          savingRatePct: null,
          coveragePct: 0,
          quality: 'UNKNOWN',
          estimated: true,
        },
        items: [],
        nextCursor: null,
        correlationId: 'mock-corr-op-empty-001',
      },
    };
  }

  if (scenario === 'operating_partial') {
    const rooms: RoomStatus[] = [
      {
        roomId: 'sample-room-01',
        scope,
        connection: 'ONLINE',
        presence: 'PRESENT',
        controlMode: 'AUTOMATIC',
        warningCodes: [],
        deviceStates: [
          {
            deviceId: 'dev-p101-ac',
            desired: 'ON',
            reported: 'ON',
            connection: 'ONLINE',
            commandStatus: 'ACKNOWLEDGED',
            observedAt: '2026-12-18T08:14:40.000Z',
            generation: 14,
          },
          {
            deviceId: 'dev-p101-light',
            desired: 'ON',
            reported: 'ON',
            connection: 'ONLINE',
            commandStatus: 'ACKNOWLEDGED',
            observedAt: '2026-12-18T08:14:40.000Z',
            generation: 14,
          },
        ],
      },
      {
        roomId: 'sample-room-02',
        scope,
        connection: 'ONLINE',
        presence: 'ABSENT',
        controlMode: 'AUTOMATIC',
        warningCodes: ['COMMAND_PENDING'],
        deviceStates: [
          {
            deviceId: 'dev-p204-ac',
            desired: 'OFF',
            reported: 'ON',
            connection: 'ONLINE',
            commandStatus: 'PENDING',
            observedAt: '2026-12-18T08:14:52.000Z',
            generation: 19,
          },
          {
            deviceId: 'dev-p204-proj',
            desired: 'OFF',
            reported: 'OFF',
            connection: 'ONLINE',
            commandStatus: 'ACKNOWLEDGED',
            observedAt: '2026-12-18T08:10:00.000Z',
            generation: 18,
          },
        ],
      },
      {
        roomId: 'sample-room-03',
        scope,
        connection: 'OFFLINE',
        presence: 'UNKNOWN',
        controlMode: 'SCHEDULE_FALLBACK',
        warningCodes: ['SENSOR_OFFLINE_FALLBACK', 'COMMAND_TIMED_OUT', 'PARTIAL_TELEMETRY_COVERAGE'],
        deviceStates: [
          {
            deviceId: 'dev-p302-ac',
            desired: 'OFF',
            reported: 'UNKNOWN',
            connection: 'OFFLINE',
            commandStatus: 'TIMED_OUT',
            observedAt: '2026-12-18T07:20:00.000Z',
            generation: 11,
          },
          {
            deviceId: 'dev-p302-light',
            desired: 'OFF',
            reported: 'UNKNOWN',
            connection: 'OFFLINE',
            commandStatus: 'ERROR',
            observedAt: '2026-12-18T07:20:00.000Z',
            generation: 11,
          },
        ],
      },
    ];

    const totals = {
      baselineKwh: 18.6,
      ecoclassKwh: null,
      savedKwh: null,
      savingRatePct: null,
      coveragePct: 66.7,
      quality: 'PARTIAL' as const,
      estimated: true as const,
    };

    return {
      scope,
      classrooms: OPERATING_CLASSROOMS,
      dashboard: {
        scope,
        asOf: OPERATING_AS_OF,
        rooms,
        energy: totals,
        correlationId: 'mock-corr-op-partial-002',
      },
      comparisonSeries: {
        jobId: 'mock-job-op-partial',
        scope,
        from: OPERATING_FROM,
        to: OPERATING_AS_OF,
        timezone: 'Asia/Ho_Chi_Minh',
        totals,
        items: [
          {
            from: OPERATING_FROM,
            to: OPERATING_AS_OF,
            roomId: 'sample-room-01',
            deviceId: null,
            values: {
              baselineKwh: 7.4,
              ecoclassKwh: 5.1,
              savedKwh: 2.3,
              savingRatePct: 31.1,
              coveragePct: 100,
              quality: 'COMPLETE',
              estimated: true,
            },
          },
          {
            from: OPERATING_FROM,
            to: OPERATING_AS_OF,
            roomId: 'sample-room-02',
            deviceId: null,
            values: {
              baselineKwh: 6.2,
              ecoclassKwh: 4.3,
              savedKwh: 1.9,
              savingRatePct: 30.6,
              coveragePct: 100,
              quality: 'COMPLETE',
              estimated: true,
            },
          },
          {
            from: OPERATING_FROM,
            to: OPERATING_AS_OF,
            roomId: 'sample-room-03',
            deviceId: null,
            values: {
              baselineKwh: 5.0,
              ecoclassKwh: null,
              savedKwh: null,
              savingRatePct: null,
              coveragePct: 0,
              quality: 'UNKNOWN',
              estimated: true,
            },
          },
        ],
        nextCursor: null,
        correlationId: 'mock-corr-op-partial-002',
      },
    };
  }

  if (scenario === 'operating_unknown') {
    const rooms: RoomStatus[] = OPERATING_CLASSROOMS.map((room, index) => ({
      roomId: room.roomId,
      scope,
      connection: 'UNKNOWN',
      presence: 'UNKNOWN',
      controlMode: 'SCHEDULE_FALLBACK',
      warningCodes: ['NO_TELEMETRY_OBSERVED'],
      deviceStates: [
        {
          deviceId: `dev-u${index + 1}-main`,
          desired: 'UNKNOWN',
          reported: 'UNKNOWN',
          connection: 'UNKNOWN',
          commandStatus: null,
          observedAt: null,
          generation: 1,
        },
      ],
    }));

    // Bám sát Handoff Phase 06: khi có lịch/công suất snapshot nhưng chưa có telemetry,
    // vẫn phản ánh đúng baselineKwh > 0, không gán 0 giả; ecoclass/saved/rate là null.
    const totals = {
      baselineKwh: 12.8,
      ecoclassKwh: null,
      savedKwh: null,
      savingRatePct: null,
      coveragePct: 0,
      quality: 'UNKNOWN' as const,
      estimated: true as const,
    };

    return {
      scope,
      classrooms: OPERATING_CLASSROOMS,
      dashboard: {
        scope,
        asOf: OPERATING_AS_OF,
        rooms,
        energy: totals,
        correlationId: 'mock-corr-op-unknown-003',
      },
      comparisonSeries: {
        jobId: 'mock-job-op-unknown',
        scope,
        from: OPERATING_FROM,
        to: OPERATING_AS_OF,
        timezone: 'Asia/Ho_Chi_Minh',
        totals,
        items: [
          {
            from: OPERATING_FROM,
            to: OPERATING_AS_OF,
            roomId: 'sample-room-01',
            deviceId: null,
            values: {
              baselineKwh: 5.2,
              ecoclassKwh: null,
              savedKwh: null,
              savingRatePct: null,
              coveragePct: 0,
              quality: 'UNKNOWN',
              estimated: true,
            },
          },
          {
            from: OPERATING_FROM,
            to: OPERATING_AS_OF,
            roomId: 'sample-room-02',
            deviceId: null,
            values: {
              baselineKwh: 4.4,
              ecoclassKwh: null,
              savedKwh: null,
              savingRatePct: null,
              coveragePct: 0,
              quality: 'UNKNOWN',
              estimated: true,
            },
          },
          {
            from: OPERATING_FROM,
            to: OPERATING_AS_OF,
            roomId: 'sample-room-03',
            deviceId: null,
            values: {
              baselineKwh: 3.2,
              ecoclassKwh: null,
              savedKwh: null,
              savingRatePct: null,
              coveragePct: 0,
              quality: 'UNKNOWN',
              estimated: true,
            },
          },
        ],
        nextCursor: null,
        correlationId: 'mock-corr-op-unknown-003',
      },
    };
  }

  if (scenario === 'operating_negative') {
    const rooms: RoomStatus[] = [
      {
        roomId: 'sample-room-01',
        scope,
        connection: 'ONLINE',
        presence: 'PRESENT',
        controlMode: 'MANUAL_OVERRIDE',
        warningCodes: ['MANUAL_OVERRIDE_ACTIVE', 'ENERGY_OVER_BASELINE'],
        deviceStates: [
          {
            deviceId: 'dev-p101-ac',
            desired: 'ON',
            reported: 'ON',
            connection: 'ONLINE',
            commandStatus: 'ACKNOWLEDGED',
            observedAt: '2026-12-18T08:14:30.000Z',
            generation: 22,
          },
        ],
      },
      {
        roomId: 'sample-room-02',
        scope,
        connection: 'ONLINE',
        presence: 'ABSENT',
        controlMode: 'MANUAL_OVERRIDE',
        warningCodes: ['MANUAL_OVERRIDE_ACTIVE'],
        deviceStates: [
          {
            deviceId: 'dev-p204-ac',
            desired: 'ON',
            reported: 'ON',
            connection: 'ONLINE',
            commandStatus: 'ACKNOWLEDGED',
            observedAt: '2026-12-18T08:14:25.000Z',
            generation: 16,
          },
        ],
      },
      {
        roomId: 'sample-room-03',
        scope,
        connection: 'ONLINE',
        presence: 'ABSENT',
        controlMode: 'AUTOMATIC',
        warningCodes: [],
        deviceStates: [
          {
            deviceId: 'dev-p302-light',
            desired: 'OFF',
            reported: 'OFF',
            connection: 'ONLINE',
            commandStatus: 'ACKNOWLEDGED',
            observedAt: '2026-12-18T08:14:10.000Z',
            generation: 9,
          },
        ],
      },
    ];

    const totals = {
      baselineKwh: 10.5,
      ecoclassKwh: 12.1,
      savedKwh: -1.6,
      savingRatePct: -15.2,
      coveragePct: 100,
      quality: 'COMPLETE' as const,
      estimated: true as const,
    };

    return {
      scope,
      classrooms: OPERATING_CLASSROOMS,
      dashboard: {
        scope,
        asOf: OPERATING_AS_OF,
        rooms,
        energy: totals,
        correlationId: 'mock-corr-op-negative-004',
      },
      comparisonSeries: {
        jobId: 'mock-job-op-negative',
        scope,
        from: OPERATING_FROM,
        to: OPERATING_AS_OF,
        timezone: 'Asia/Ho_Chi_Minh',
        totals,
        items: [
          {
            from: OPERATING_FROM,
            to: OPERATING_AS_OF,
            roomId: 'sample-room-01',
            deviceId: null,
            values: {
              baselineKwh: 4.5,
              ecoclassKwh: 6.0,
              savedKwh: -1.5,
              savingRatePct: -33.3,
              coveragePct: 100,
              quality: 'COMPLETE',
              estimated: true,
            },
          },
          {
            from: OPERATING_FROM,
            to: OPERATING_AS_OF,
            roomId: 'sample-room-02',
            deviceId: null,
            values: {
              baselineKwh: 3.5,
              ecoclassKwh: 4.1,
              savedKwh: -0.6,
              savingRatePct: -17.1,
              coveragePct: 100,
              quality: 'COMPLETE',
              estimated: true,
            },
          },
          {
            from: OPERATING_FROM,
            to: OPERATING_AS_OF,
            roomId: 'sample-room-03',
            deviceId: null,
            values: {
              baselineKwh: 2.5,
              ecoclassKwh: 2.0,
              savedKwh: 0.5,
              savingRatePct: 20.0,
              coveragePct: 100,
              quality: 'COMPLETE',
              estimated: true,
            },
          },
        ],
        nextCursor: null,
        correlationId: 'mock-corr-op-negative-004',
      },
    };
  }

  if (scenario === 'operating_zero_baseline') {
    const rooms: RoomStatus[] = [
      {
        roomId: 'sample-room-01',
        scope,
        connection: 'ONLINE',
        presence: 'PRESENT',
        controlMode: 'MANUAL_OVERRIDE',
        warningCodes: ['MANUAL_OVERRIDE_ACTIVE'],
        deviceStates: [
          {
            deviceId: 'dev-p101-light',
            desired: 'ON',
            reported: 'ON',
            connection: 'ONLINE',
            commandStatus: 'ACKNOWLEDGED',
            observedAt: '2026-12-18T08:14:55.000Z',
            generation: 8,
          },
        ],
      },
      {
        roomId: 'sample-room-02',
        scope,
        connection: 'ONLINE',
        presence: 'ABSENT',
        controlMode: 'AUTOMATIC',
        warningCodes: [],
        deviceStates: [
          {
            deviceId: 'dev-p204-ac',
            desired: 'OFF',
            reported: 'OFF',
            connection: 'ONLINE',
            commandStatus: 'ACKNOWLEDGED',
            observedAt: '2026-12-18T08:14:50.000Z',
            generation: 5,
          },
        ],
      },
    ];

    // Baseline = 0 => savingRatePct bắt buộc null (hiển thị N/A)
    const totals = {
      baselineKwh: 0,
      ecoclassKwh: 0.45,
      savedKwh: -0.45,
      savingRatePct: null,
      coveragePct: 100,
      quality: 'COMPLETE' as const,
      estimated: true as const,
    };

    return {
      scope,
      classrooms: OPERATING_CLASSROOMS.slice(0, 2),
      dashboard: {
        scope,
        asOf: OPERATING_AS_OF,
        rooms,
        energy: totals,
        correlationId: 'mock-corr-op-zero-005',
      },
      comparisonSeries: {
        jobId: 'mock-job-op-zero',
        scope,
        from: OPERATING_FROM,
        to: OPERATING_AS_OF,
        timezone: 'Asia/Ho_Chi_Minh',
        totals,
        items: [
          {
            from: OPERATING_FROM,
            to: OPERATING_AS_OF,
            roomId: 'sample-room-01',
            deviceId: null,
            values: {
              baselineKwh: 0,
              ecoclassKwh: 0.45,
              savedKwh: -0.45,
              savingRatePct: null,
              coveragePct: 100,
              quality: 'COMPLETE',
              estimated: true,
            },
          },
          {
            from: OPERATING_FROM,
            to: OPERATING_AS_OF,
            roomId: 'sample-room-02',
            deviceId: null,
            values: {
              baselineKwh: 0,
              ecoclassKwh: 0,
              savedKwh: 0,
              savingRatePct: null,
              coveragePct: 100,
              quality: 'COMPLETE',
              estimated: true,
            },
          },
        ],
        nextCursor: null,
        correlationId: 'mock-corr-op-zero-005',
      },
    };
  }

  // Mặc định: operating_complete (COMPLETE, tiết kiệm dương rõ ràng)
  const rooms: RoomStatus[] = [
    {
      roomId: 'sample-room-01',
      scope,
      connection: 'ONLINE',
      presence: 'PRESENT',
      controlMode: 'AUTOMATIC',
      warningCodes: [],
      deviceStates: [
        {
          deviceId: 'dev-p101-ac',
          desired: 'ON',
          reported: 'ON',
          connection: 'ONLINE',
          commandStatus: 'ACKNOWLEDGED',
          observedAt: '2026-12-18T08:14:48.000Z',
          generation: 14,
        },
        {
          deviceId: 'dev-p101-light',
          desired: 'ON',
          reported: 'ON',
          connection: 'ONLINE',
          commandStatus: 'ACKNOWLEDGED',
          observedAt: '2026-12-18T08:14:48.000Z',
          generation: 14,
        },
      ],
    },
    {
      roomId: 'sample-room-02',
      scope,
      connection: 'ONLINE',
      presence: 'ABSENT',
      controlMode: 'AUTOMATIC',
      warningCodes: ['COMMAND_PENDING'],
      deviceStates: [
        {
          deviceId: 'dev-p204-ac',
          desired: 'OFF',
          reported: 'ON',
          connection: 'ONLINE',
          commandStatus: 'PENDING',
          observedAt: '2026-12-18T08:14:55.000Z',
          generation: 21,
        },
        {
          deviceId: 'dev-p204-proj',
          desired: 'OFF',
          reported: 'OFF',
          connection: 'ONLINE',
          commandStatus: 'ACKNOWLEDGED',
          observedAt: '2026-12-18T08:11:12.000Z',
          generation: 20,
        },
      ],
    },
    {
      roomId: 'sample-room-03',
      scope,
      connection: 'ONLINE',
      presence: 'ABSENT',
      controlMode: 'MANUAL_OVERRIDE',
      warningCodes: ['MANUAL_OVERRIDE_ACTIVE'],
      deviceStates: [
        {
          deviceId: 'dev-p302-ac',
          desired: 'OFF',
          reported: 'OFF',
          connection: 'ONLINE',
          commandStatus: 'ACKNOWLEDGED',
          observedAt: '2026-12-18T08:14:32.000Z',
          generation: 12,
        },
        {
          deviceId: 'dev-p302-light',
          desired: 'ON',
          reported: 'ON',
          connection: 'ONLINE',
          commandStatus: 'ACKNOWLEDGED',
          observedAt: '2026-12-18T08:14:32.000Z',
          generation: 12,
        },
      ],
    },
  ];

  const totals = {
    baselineKwh: 21.4,
    ecoclassKwh: 13.85,
    savedKwh: 7.55,
    savingRatePct: 35.3,
    coveragePct: 100,
    quality: 'COMPLETE' as const,
    estimated: true as const,
  };

  return {
    scope,
    classrooms: OPERATING_CLASSROOMS,
    dashboard: {
      scope,
      asOf: OPERATING_AS_OF,
      rooms,
      energy: totals,
      correlationId: 'mock-corr-op-complete-001',
    },
    comparisonSeries: {
      jobId: 'mock-job-op-complete',
      scope,
      from: OPERATING_FROM,
      to: OPERATING_AS_OF,
      timezone: 'Asia/Ho_Chi_Minh',
      totals,
      items: [
        {
          from: OPERATING_FROM,
          to: OPERATING_AS_OF,
          roomId: 'sample-room-01',
          deviceId: null,
          values: {
            baselineKwh: 8.8,
            ecoclassKwh: 6.2,
            savedKwh: 2.6,
            savingRatePct: 29.5,
            coveragePct: 100,
            quality: 'COMPLETE',
            estimated: true,
          },
        },
        {
          from: OPERATING_FROM,
          to: OPERATING_AS_OF,
          roomId: 'sample-room-02',
          deviceId: null,
          values: {
            baselineKwh: 7.2,
            ecoclassKwh: 4.15,
            savedKwh: 3.05,
            savingRatePct: 42.4,
            coveragePct: 100,
            quality: 'COMPLETE',
            estimated: true,
          },
        },
        {
          from: OPERATING_FROM,
          to: OPERATING_AS_OF,
          roomId: 'sample-room-03',
          deviceId: null,
          values: {
            baselineKwh: 5.4,
            ecoclassKwh: 3.5,
            savedKwh: 1.9,
            savingRatePct: 35.2,
            coveragePct: 100,
            quality: 'COMPLETE',
            estimated: true,
          },
        },
      ],
      nextCursor: null,
      correlationId: 'mock-corr-op-complete-001',
    },
  };
}

/** Dữ liệu fixture độc lập hoàn toàn cho phiên DEMO:<runId>, tuyệt đối không trộn với OPERATING */
export function buildDemoBundle(scope: DataScope): MockScopeBundle {
  const rooms: RoomStatus[] = [
    {
      roomId: 'demo-room-01',
      scope,
      connection: 'ONLINE',
      presence: 'ABSENT',
      controlMode: 'AUTOMATIC',
      warningCodes: [],
      deviceStates: [
        {
          deviceId: 'demo-dev-a1-ac',
          desired: 'OFF',
          reported: 'OFF',
          connection: 'ONLINE',
          commandStatus: 'ACKNOWLEDGED',
          observedAt: '2026-12-18T05:19:50.000Z',
          generation: 7,
        },
        {
          deviceId: 'demo-dev-a1-light',
          desired: 'OFF',
          reported: 'OFF',
          connection: 'ONLINE',
          commandStatus: 'ACKNOWLEDGED',
          observedAt: '2026-12-18T05:19:50.000Z',
          generation: 7,
        },
      ],
    },
    {
      roomId: 'demo-room-02',
      scope,
      connection: 'OFFLINE',
      presence: 'UNKNOWN',
      controlMode: 'SCHEDULE_FALLBACK',
      warningCodes: ['SENSOR_OFFLINE_FALLBACK'],
      deviceStates: [
        {
          deviceId: 'demo-dev-b2-ac',
          desired: 'ON',
          reported: 'ON',
          connection: 'OFFLINE',
          commandStatus: 'PARTIAL',
          observedAt: '2026-12-18T05:12:00.000Z',
          generation: 5,
        },
      ],
    },
  ];

  const totals = {
    baselineKwh: 9.6,
    ecoclassKwh: 5.4,
    savedKwh: 4.2,
    savingRatePct: 43.8,
    coveragePct: 100,
    quality: 'COMPLETE' as const,
    estimated: true as const,
  };

  return {
    scope,
    classrooms: DEMO_CLASSROOMS,
    dashboard: {
      scope,
      asOf: DEMO_SIMULATED_AT,
      rooms,
      energy: totals,
      correlationId: 'mock-corr-demo-run-01',
    },
    comparisonSeries: {
      jobId: 'mock-job-demo-run-01',
      scope,
      from: DEMO_STARTED_AT,
      to: DEMO_SIMULATED_AT,
      timezone: 'Asia/Ho_Chi_Minh',
      totals,
      items: [
        {
          from: DEMO_STARTED_AT,
          to: DEMO_SIMULATED_AT,
          roomId: 'demo-room-01',
          deviceId: null,
          values: {
            baselineKwh: 5.4,
            ecoclassKwh: 2.2,
            savedKwh: 3.2,
            savingRatePct: 59.3,
            coveragePct: 100,
            quality: 'COMPLETE',
            estimated: true,
          },
        },
        {
          from: DEMO_STARTED_AT,
          to: DEMO_SIMULATED_AT,
          roomId: 'demo-room-02',
          deviceId: null,
          values: {
            baselineKwh: 4.2,
            ecoclassKwh: 3.2,
            savedKwh: 1.0,
            savingRatePct: 23.8,
            coveragePct: 100,
            quality: 'COMPLETE',
            estimated: true,
          },
        },
      ],
      nextCursor: null,
      correlationId: 'mock-corr-demo-run-01',
    },
  };
}
