import { describe, expect, it, vi } from 'vitest';
import { APP_DEFAULTS, resolveRuntimeConfig } from '../config/env';
import {
  AdapterError,
  AwsApiAdapter,
  CONTRACT_OPERATION_MAP,
  createApiAdapter,
  MOCK_LOCAL_CREDENTIALS,
  MockApiAdapter,
} from '../services';
import { escapeCsvCell } from '../services/mockScheduleUtils';

describe('Contract Adapter (38 Operations) & Mock/AWS Boundary (TC09)', () => {
  it('ánh xạ đủ 38 operations OpenAPI trên cả MockApiAdapter và AwsApiAdapter', () => {
    const opIds = Object.keys(CONTRACT_OPERATION_MAP);
    expect(opIds).toHaveLength(38);

    const mockAdapter = new MockApiAdapter({ latencyMs: 0 });
    const awsAdapter = new AwsApiAdapter({ baseUrl: 'https://example.invalid/api/v1' });

    for (const op of Object.values(CONTRACT_OPERATION_MAP)) {
      const mockRecord = mockAdapter as unknown as Record<string, unknown>;
      const awsRecord = awsAdapter as unknown as Record<string, unknown>;
      expect(typeof mockRecord[op.adapterMethod]).toBe('function');
      expect(typeof awsRecord[op.adapterMethod]).toBe('function');
    }
  });

  it('tách biệt dữ liệu OPERATING và DEMO:<runId> trong Mock Mode', async () => {
    const adapter = new MockApiAdapter({ latencyMs: 0 });

    const operating = await adapter.getDashboard({ scope: APP_DEFAULTS.DEFAULT_SCOPE });
    const demo = await adapter.getDashboard({ scope: APP_DEFAULTS.DEMO_SAMPLE_SCOPE });

    expect(operating.scope).toBe('OPERATING');
    expect(demo.scope).toBe('DEMO:run-demo-01');
    expect(operating.energy.estimated).toBe(true);
    expect(demo.energy.estimated).toBe(true);
    expect(operating.rooms.map((r) => r.roomId)).not.toEqual(demo.rooms.map((r) => r.roomId));
    expect(operating.energy.baselineKwh).not.toBe(demo.energy.baselineKwh);
  });

  it('trả lỗi 400 INVALID_TIME_RANGE khi chỉ truyền 1 đầu from hoặc to', async () => {
    const adapter = new MockApiAdapter({ latencyMs: 0 });

    await expect(
      adapter.getDashboard({ from: '2026-12-18T00:00:00.000Z' }),
    ).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_TIME_RANGE',
    });
  });

  it('xác thực Mock Mode: login/session/expiry/logout và chặn 401 khi requireAuth=true', async () => {
    const adapter = new MockApiAdapter({ latencyMs: 0, requireAuth: true });

    await expect(adapter.getSession()).rejects.toMatchObject({
      status: 401,
      code: 'SESSION_REQUIRED',
    });
    await expect(adapter.getDashboard()).rejects.toMatchObject({
      status: 401,
      code: 'SESSION_REQUIRED',
    });

    await expect(
      adapter.login({ username: 'wrong', password: 'wrong' }),
    ).rejects.toMatchObject({
      status: 401,
      code: 'INVALID_CREDENTIALS',
    });

    const session = await adapter.login(MOCK_LOCAL_CREDENTIALS);
    expect(session.username).toBe(MOCK_LOCAL_CREDENTIALS.username);
    expect(session.csrfToken).toBeTruthy();

    const verified = await adapter.getSession();
    expect(verified.username).toBe(session.username);

    adapter.expireMockSession();
    await expect(adapter.getSession()).rejects.toMatchObject({
      status: 401,
      code: 'SESSION_EXPIRED',
    });

    await adapter.login(MOCK_LOCAL_CREDENTIALS);
    await adapter.logout();
    await expect(adapter.getSession()).rejects.toMatchObject({
      status: 401,
      code: 'SESSION_REQUIRED',
    });
  });

  it('CRUD phòng/thiết bị + kiểm tra expectedRevision (409 REVISION_CONFLICT)', async () => {
    const adapter = new MockApiAdapter({ latencyMs: 0 });
    const created = await adapter.createClassroom({
      name: 'P401 — Phòng thí nghiệm mới',
      description: 'Kiểm thử CRUD',
    });
    expect(created.revision).toBe(1);

    const updated = await adapter.updateClassroom(created.roomId, {
      name: 'P401 — Đã đổi tên',
      description: 'Cập nhật',
      expectedRevision: 1,
    });
    expect(updated.revision).toBe(2);

    await expect(
      adapter.updateClassroom(created.roomId, {
        name: 'Sai revision',
        expectedRevision: 1,
      }),
    ).rejects.toMatchObject({ status: 409, code: 'REVISION_CONFLICT' });

    const dev = await adapter.createDevice(created.roomId, {
      name: 'Điều hòa thử nghiệm',
      ratedPowerW: 1600,
    });
    expect(dev.ratedPowerW).toBe(1600);

    await adapter.retireDevice(created.roomId, dev.deviceId, 1);
    const retiredDev = await adapter.getDevice(created.roomId, dev.deviceId);
    expect(retiredDev.active).toBe(false);

    await adapter.retireClassroom(created.roomId, 2);
    const retiredRoom = await adapter.getClassroom(created.roomId);
    expect(retiredRoom.active).toBe(false);
  });

  it('phát hiện trùng lịch (409 SCHEDULE_OVERLAP) gồm lịch tuần và lịch qua ngày (endDayOffset=1)', async () => {
    const adapter = new MockApiAdapter({ latencyMs: 0 });

    // Trùng với sch-p101-weekly-01 (T2/T4/T6 07:30-11:00)
    await expect(
      adapter.createSchedule('sample-room-01', {
        kind: 'WEEKLY',
        name: 'Lịch trùng T2',
        enabled: true,
        startDate: '2026-12-01',
        throughDate: '2027-01-31',
        weekdays: ['MON'],
        startTime: '10:00',
        endTime: '12:00',
        endDayOffset: 0,
        timeZone: 'Asia/Ho_Chi_Minh',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'SCHEDULE_OVERLAP' });

    // Trùng với sch-p302-overnight-04 (T6 22:00 -> T7 01:30) khi tạo lịch sáng T7 00:30-02:00
    await expect(
      adapter.createSchedule('sample-room-03', {
        kind: 'WEEKLY',
        name: 'Lịch trùng ranh giới qua ngày T7',
        enabled: true,
        startDate: '2026-12-01',
        throughDate: '2027-01-31',
        weekdays: ['SAT'],
        startTime: '00:30',
        endTime: '02:00',
        endDayOffset: 0,
        timeZone: 'Asia/Ho_Chi_Minh',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'SCHEDULE_OVERLAP' });

    // Lịch hợp lệ không trùng
    const created = await adapter.createSchedule('sample-room-01', {
      kind: 'ONE_TIME',
      name: 'Buổi ôn tập bổ sung',
      enabled: true,
      startsAt: '2026-12-27T01:00:00.000Z',
      endsAt: '2026-12-27T03:00:00.000Z',
    });
    expect(created.revision).toBe(1);
    await adapter.cancelSchedule('sample-room-01', created.scheduleId, 1);
  });

  it('Control: 202 PENDING không tự đổi reported; polling ACK và TIMED_OUT retry 0→1→2', async () => {
    const adapter = new MockApiAdapter({ latencyMs: 0 });

    // Trường hợp ACK bình thường
    const cmd = await adapter.createDeviceOverride('sample-room-01', 'dev-p101-ac', {
      scope: 'OPERATING',
      desired: 'OFF',
      durationMinutes: 20,
    });
    expect(cmd.status).toBe('PENDING');
    // Chưa poll -> reported vẫn là ON (không tự đổi trước ACK)
    const beforeAck = await adapter.getRoomStatus('sample-room-01');
    const devBefore = beforeAck.deviceStates.find((d) => d.deviceId === 'dev-p101-ac');
    expect(devBefore?.desired).toBe('OFF');
    expect(devBefore?.reported).toBe('ON');
    expect(devBefore?.commandStatus).toBe('PENDING');

    const afterAck = await adapter.getCommand(cmd.commandId, 'OPERATING');
    expect(afterAck.status).toBe('ACKNOWLEDGED');
    const statusAfterAck = await adapter.getRoomStatus('sample-room-01');
    expect(statusAfterAck.deviceStates.find((d) => d.deviceId === 'dev-p101-ac')?.reported).toBe('OFF');

    // Hủy override
    const cancelCmd = await adapter.cancelDeviceOverride('sample-room-01', 'dev-p101-ac', {
      scope: 'OPERATING',
      overrideId: cmd.overrideId!,
    });
    expect(cancelCmd.status).toBe('PENDING');

    // Trường hợp TIMED_OUT (attempt 0 -> 1 -> 2 -> TIMED_OUT)
    adapter.setMockAckBehavior('timeout');
    const timeoutCmd = await adapter.createDeviceOverride('sample-room-01', 'dev-p101-light', {
      scope: 'OPERATING',
      desired: 'OFF',
      durationMinutes: 15,
    });
    const p1 = await adapter.getCommand(timeoutCmd.commandId, 'OPERATING');
    expect(p1.status).toBe('PENDING');
    expect(p1.devices[0].attempt).toBe(1);
    const p2 = await adapter.getCommand(timeoutCmd.commandId, 'OPERATING');
    expect(p2.status).toBe('PENDING');
    expect(p2.devices[0].attempt).toBe(2);
    const p3 = await adapter.getCommand(timeoutCmd.commandId, 'OPERATING');
    expect(p3.status).toBe('TIMED_OUT');
    expect(p3.devices[0].reported).toBe('ON');
  });

  it('Energy Report async job, giới hạn 90 ngày (422), 409 REPORT_NOT_READY và CSV formula escaping', async () => {
    const adapter = new MockApiAdapter({ latencyMs: 0 });

    // Vượt quá 90 ngày -> 422 REPORT_RANGE_EXCEEDED
    await expect(
      adapter.createEnergyReport({
        scope: 'OPERATING',
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-06-01T00:00:00.000Z',
        granularity: 'MONTH',
      }),
    ).rejects.toMatchObject({ status: 422, code: 'REPORT_RANGE_EXCEEDED' });

    adapter.setMockEnergyJobMode('partial');
    const job = await adapter.createEnergyReport({
      scope: 'OPERATING',
      from: '2026-12-18T00:00:00.000Z',
      to: '2026-12-24T00:00:00.000Z',
      granularity: 'DAY',
    });
    expect(job.status).toBe('PENDING');

    // Chưa xong -> 409 REPORT_NOT_READY
    await expect(adapter.getEnergyResult(job.jobId, { scope: 'OPERATING' })).rejects.toMatchObject({
      status: 409,
      code: 'REPORT_NOT_READY',
    });

    const running = await adapter.getEnergyReportJob(job.jobId, 'OPERATING');
    expect(running.status).toBe('RUNNING');
    const succeeded = await adapter.getEnergyReportJob(job.jobId, 'OPERATING');
    expect(succeeded.status).toBe('SUCCEEDED');

    const res = await adapter.getEnergyResult(job.jobId, { scope: 'OPERATING' });
    expect(res.totals.quality).toBe('PARTIAL');
    expect(res.totals.ecoclassKwh).toBeNull();

    const csv = await adapter.downloadEnergyCsv(job.jobId, 'OPERATING');
    expect(csv).toContain('rowType,scope,from,to,timezone');
    expect(csv).toContain('TOTAL,OPERATING');
    expect(csv).toContain(',PARTIAL,true');

    // Chống CSV Formula Injection
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(escapeCsvCell('-1.50', true)).toBe('-1.50');
  });

  it('trả đúng giá trị null/N/A, baseline UNKNOWN > 0 và số âm cho các kịch bản năng lượng Dashboard', async () => {
    const adapter = new MockApiAdapter({ latencyMs: 0 });

    adapter.setMockScenario('operating_partial');
    const partial = await adapter.getDashboard();
    expect(partial.energy.quality).toBe('PARTIAL');
    expect(partial.energy.ecoclassKwh).toBeNull();
    expect(partial.energy.savedKwh).toBeNull();
    expect(partial.energy.savingRatePct).toBeNull();
    expect(partial.energy.coveragePct).toBeCloseTo(66.7, 1);

    adapter.setMockScenario('operating_unknown');
    const unknown = await adapter.getDashboard();
    expect(unknown.energy.quality).toBe('UNKNOWN');
    expect(unknown.energy.baselineKwh).toBeGreaterThan(0);
    expect(unknown.energy.ecoclassKwh).toBeNull();
    expect(unknown.energy.coveragePct).toBe(0);

    adapter.setMockScenario('operating_negative');
    const negative = await adapter.getDashboard();
    expect(negative.energy.savedKwh).toBeLessThan(0);
    expect(negative.energy.savingRatePct).toBeLessThan(0);

    adapter.setMockScenario('operating_zero_baseline');
    const zeroBase = await adapter.getDashboard();
    expect(zeroBase.energy.baselineKwh).toBe(0);
    expect(zeroBase.energy.savingRatePct).toBeNull();
  });

  it('Simulation & Settings tách scope và kiểm tra biên hợp lệ', async () => {
    const adapter = new MockApiAdapter({ latencyMs: 0 });
    const scenarios = await adapter.listScenarios();
    expect(scenarios.items.length).toBe(3);

    const run = await adapter.startSimulation({
      scenarioId: 'absence',
      speed: 10,
      roomIds: ['sample-room-01'],
    });
    expect(run.scope).toBe(`DEMO:${run.runId}`);
    expect(run.rooms).toHaveLength(1);

    const demoRoomId = run.rooms[0].roomId;
    await adapter.setSimulationPresence(run.runId, { roomId: demoRoomId, present: false });
    const demoStatus = await adapter.getRoomStatus(demoRoomId, run.scope);
    expect(demoStatus.presence).toBe('ABSENT');

    const stopped = await adapter.stopSimulationRun(run.runId);
    expect(stopped.state).toBe('STOPPING');
    const finalRun = await adapter.getSimulationRun(run.runId);
    expect(finalRun.state).toBe('STOPPED');

    const settings = await adapter.getSettings();
    const updatedSettings = await adapter.updateSettings({
      absenceGraceMinutes: 8,
      defaultOverrideMinutes: 45,
      expectedRevision: settings.revision,
    });
    expect(updatedSettings.absenceGraceMinutes).toBe(8);
    expect(updatedSettings.defaultOverrideMinutes).toBe(45);
    expect(updatedSettings.revision).toBe(settings.revision + 1);
  });

  it('AwsApiAdapter KHÔNG tự fallback sang Mock và gửi đủ Cookie/CSRF/Idempotency-Key', async () => {
    const config = resolveRuntimeConfig({ VITE_API_MODE: 'aws', VITE_API_BASE_URL: '' });
    const unconfigured = createApiAdapter(config);
    expect(unconfigured.mode).toBe('aws');
    expect(unconfigured).toBeInstanceOf(AwsApiAdapter);

    await expect(unconfigured.getDashboard()).rejects.toBeInstanceOf(AdapterError);
    await expect(unconfigured.getDashboard()).rejects.toMatchObject({
      code: 'AWS_API_NOT_CONFIGURED',
      status: 503,
    });

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            username: 'admin-aws',
            expiresAt: '2026-12-24T12:00:00.000Z',
            csrfToken: 'csrf-token-xyz',
            correlationId: 'corr-login',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            roomId: 'room-1',
            name: 'P101',
            description: '',
            active: true,
            revision: 1,
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 'SESSION_REQUIRED',
            message: 'Phiên không hợp lệ.',
            correlationId: 'corr-401',
          }),
          { status: 401, headers: { 'content-type': 'application/json' } },
        ),
      );

    const awsAdapter = new AwsApiAdapter({
      baseUrl: '/api/v1',
      fetchImpl: mockFetch,
    });

    await awsAdapter.login({ username: 'admin-aws', password: 'test-only-password' });
    await awsAdapter.createClassroom({ name: 'P101' }, { idempotencyKey: 'idem-test-1' });

    expect(mockFetch).toHaveBeenNthCalledWith(
      2,
      `${window.location.origin}/api/v1/classrooms`,
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        redirect: 'error',
        headers: expect.objectContaining({
          'X-CSRF-Token': 'csrf-token-xyz',
          'Idempotency-Key': 'idem-test-1',
        }),
      }),
    );

    await expect(awsAdapter.getDashboard()).rejects.toMatchObject({
      status: 401,
      code: 'SESSION_REQUIRED',
      correlationId: 'corr-401',
    });

    const networkErrAdapter = new AwsApiAdapter({
      baseUrl: 'https://example.invalid/api/v1',
      fetchImpl: vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch')),
    });
    await expect(networkErrAdapter.getDashboard()).rejects.toMatchObject({
      status: 0,
      code: 'AWS_NETWORK_ERROR',
    });
  });
});
