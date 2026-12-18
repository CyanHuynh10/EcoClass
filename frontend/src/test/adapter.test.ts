import { describe, expect, it, vi } from 'vitest';
import { APP_DEFAULTS, resolveRuntimeConfig } from '../config/env';
import {
  AdapterError,
  AwsApiAdapter,
  createApiAdapter,
  MockApiAdapter,
} from '../services';

describe('Contract Adapter & Mock/AWS Boundary (TC08)', () => {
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

  it('trả đúng giá trị null/N/A, baseline UNKNOWN > 0 và số âm cho các kịch bản năng lượng', async () => {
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

  it('AwsApiAdapter KHÔNG tự fallback sang Mock khi chưa cấu hình URL', async () => {
    const config = resolveRuntimeConfig({ VITE_API_MODE: 'aws', VITE_API_BASE_URL: '' });
    const adapter = createApiAdapter(config);

    expect(adapter.mode).toBe('aws');
    expect(adapter).toBeInstanceOf(AwsApiAdapter);

    let caught: unknown;
    try {
      await adapter.getDashboard();
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AdapterError);
    expect(caught).toMatchObject({
      code: 'AWS_API_NOT_CONFIGURED',
      status: 503,
    });
  });

  it('AwsApiAdapter giữ nguyên lỗi HTTP 401 SESSION_REQUIRED và lỗi mạng, không fallback sang Mock', async () => {
    const mockFetch401 = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: 'SESSION_REQUIRED',
          message: 'Phiên đăng nhập không hợp lệ.',
          correlationId: 'corr-aws-401',
        }),
        {
          status: 401,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );

    const awsAdapter = new AwsApiAdapter({
      baseUrl: 'https://example.invalid/api/v1',
      fetchImpl: mockFetch401,
    });

    await expect(awsAdapter.getDashboard()).rejects.toMatchObject({
      status: 401,
      code: 'SESSION_REQUIRED',
      correlationId: 'corr-aws-401',
    });

    expect(mockFetch401).toHaveBeenCalledWith(
      'https://example.invalid/api/v1/dashboard?scope=OPERATING',
      expect.objectContaining({ credentials: 'include', method: 'GET' }),
    );

    const mockFetchNetworkError = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    const awsNetworkErrAdapter = new AwsApiAdapter({
      baseUrl: 'https://example.invalid/api/v1',
      fetchImpl: mockFetchNetworkError,
    });

    await expect(awsNetworkErrAdapter.getDashboard()).rejects.toMatchObject({
      status: 0,
      code: 'AWS_NETWORK_ERROR',
    });
  });
});
