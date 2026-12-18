import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  FlaskConical,
  Gauge,
  Info,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { APP_DEFAULTS } from '../config/env';
import { useAppContext } from '../context/appContext';
import {
  AdapterError,
  MOCK_SCENARIO_OPTIONS,
  type MockScenarioId,
} from '../services';
import type { Classroom, Dashboard, DataScope, EnergyResult } from '../types/contract';
import {
  formatCoverage,
  formatDateTimeVN,
  formatKwh,
  formatSavingRate,
} from '../utils/format';
import { EnergyComparisonChart } from '../components/dashboard/EnergyComparisonChart';
import { RoomFleetSummary } from '../components/dashboard/RoomFleetSummary';
import { RoomStatusTable } from '../components/dashboard/RoomStatusTable';
import {
  Alert,
  Button,
  Card,
  DashboardSkeleton,
  DataQualityBadge,
  EmptyState,
  ErrorState,
  Select,
  useToast,
} from '../components/ui';

const SCOPE_OPTIONS: ReadonlyArray<{ value: DataScope; label: string }> = [
  { value: APP_DEFAULTS.DEFAULT_SCOPE, label: 'Vận hành (OPERATING)' },
  { value: APP_DEFAULTS.DEMO_SAMPLE_SCOPE, label: 'Mô phỏng (DEMO:run-demo-01)' },
];

type LoadState = 'loading' | 'success' | 'error';

export function DashboardPage() {
  const { adapter, scope, setScope, mockScenario, setMockScenario } = useAppContext();
  const { pushToast } = useToast();

  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [forceLoadingPreview, setForceLoadingPreview] = useState(false);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [comparisonSeries, setComparisonSeries] = useState<EnergyResult | null>(null);
  const [errorInfo, setErrorInfo] = useState<{
    message: string;
    code?: string;
    correlationId?: string;
  } | null>(null);

  const isMock = adapter.mode === 'mock';

  const fetchData = useCallback(
    async (notifySuccess = false) => {
      void mockScenario;
      setLoadState('loading');
      setErrorInfo(null);

      try {
        const [dashRes, roomRes, seriesRes] = await Promise.all([
          adapter.getDashboard({ scope }),
          adapter.listClassrooms({ scope }),
          adapter.getComparisonSeries({ scope }),
        ]);

        setDashboard(dashRes);
        setClassrooms(roomRes.items);
        setComparisonSeries(seriesRes);
        setLoadState('success');

        if (notifySuccess) {
          pushToast({
            variant: 'success',
            title: 'Đã làm mới dữ liệu tổng quan',
            description: `Phạm vi ${dashRes.scope} · Mốc ${formatDateTimeVN(dashRes.asOf)}`,
          });
        }
      } catch (err) {
        if (err instanceof AdapterError) {
          setErrorInfo({
            message: err.message,
            code: err.code,
            correlationId: err.correlationId,
          });
        } else {
          setErrorInfo({
            message: 'Đã xảy ra lỗi không xác định khi tải dữ liệu Dashboard.',
            code: 'UNKNOWN_CLIENT_ERROR',
          });
        }
        setDashboard(null);
        setComparisonSeries(null);
        setLoadState('error');
      }
    },
    [adapter, scope, mockScenario, pushToast],
  );

  useEffect(() => {
    void fetchData(false);
  }, [fetchData]);

  const handleScenarioChange = (nextScenario: MockScenarioId) => {
    setForceLoadingPreview(false);
    setMockScenario(nextScenario);
    if (scope !== APP_DEFAULTS.DEFAULT_SCOPE) {
      setScope(APP_DEFAULTS.DEFAULT_SCOPE);
    }
  };

  const handleResetToDefault = () => {
    setForceLoadingPreview(false);
    setScope(APP_DEFAULTS.DEFAULT_SCOPE);
    if (isMock) {
      setMockScenario('operating_complete');
    } else {
      void fetchData(false);
    }
  };

  const energy = dashboard?.energy ?? null;
  const isNegativeSaved = energy?.savedKwh !== null && energy !== null && energy.savedKwh < 0;
  const isZeroBaseline = energy !== null && energy.baselineKwh === 0;

  return (
    <div className="space-y-5">
      {/* Thanh điều khiển ngữ cảnh (Scope + kịch bản kiểm thử Mock Mode + Làm mới) */}
      <Card padded={false} className="p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <Select
              id="dashboard-scope-select"
              label="Phạm vi dữ liệu (Scope)"
              value={scope}
              onChange={(e) => {
                setForceLoadingPreview(false);
                setScope(e.target.value);
              }}
              options={SCOPE_OPTIONS}
              className="min-w-[230px]"
            />

            {isMock && scope === APP_DEFAULTS.DEFAULT_SCOPE && (
              <Select
                id="dashboard-scenario-select"
                label="Kịch bản Fixture (Duyệt Phase 07)"
                value={mockScenario}
                onChange={(e) => handleScenarioChange(e.target.value as MockScenarioId)}
                options={MOCK_SCENARIO_OPTIONS.map((opt) => ({
                  value: opt.id,
                  label: opt.label,
                }))}
                className="min-w-[280px]"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isMock && (
              <Button
                variant={forceLoadingPreview ? 'accent' : 'secondary'}
                size="sm"
                leftIcon={<FlaskConical className="h-3.5 w-3.5" />}
                onClick={() => setForceLoadingPreview((prev) => !prev)}
                aria-pressed={forceLoadingPreview}
              >
                {forceLoadingPreview ? 'Thoát xem Loading' : 'Xem trạng thái Loading'}
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              loading={loadState === 'loading'}
              onClick={() => {
                setForceLoadingPreview(false);
                void fetchData(true);
              }}
            >
              Làm mới
            </Button>
          </div>
        </div>

        {/* Ghi chú minh bạch: Mock Mode & điện năng ước tính */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t-2 border-[#141A17]/15 pt-3 text-xs text-[#18382E]">
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#18382E]" aria-hidden="true" />
            <span>
              {isMock ? (
                <>
                  <strong>Chế độ Mock Mode:</strong> Hiển thị dữ liệu fixture độc lập theo OpenAPI
                  Contract (chưa kết nối AWS production).{' '}
                </>
              ) : (
                <>
                  <strong>Chế độ AWS Mode:</strong> Đọc trực tiếp từ API Gateway (không tự chuyển
                  Mock khi lỗi).{' '}
                </>
              )}
              <strong>Điện năng ước tính</strong> từ trạng thái xác nhận và công suất định mức (không
              phải đồng hồ đo vật lý).
            </span>
          </div>

          {dashboard && (
            <span className="tabular-nums font-medium text-[#141A17] whitespace-nowrap">
              Mốc dữ liệu: {formatDateTimeVN(dashboard.asOf)}
            </span>
          )}
        </div>
      </Card>

      {/* Hiển thị các trạng thái UI rõ ràng: Loading -> Error -> Empty -> Success */}
      {forceLoadingPreview || loadState === 'loading' ? (
        <DashboardSkeleton />
      ) : loadState === 'error' ? (
        <ErrorState
          title="Không thể tải dữ liệu Dashboard"
          message={errorInfo?.message ?? 'Lỗi kết nối nguồn dữ liệu.'}
          code={errorInfo?.code}
          correlationId={errorInfo?.correlationId}
          onRetry={handleResetToDefault}
        />
      ) : dashboard && dashboard.rooms.length === 0 ? (
        <EmptyState
          title="Chưa có phòng học trong phạm vi này"
          description={`Phạm vi ${dashboard.scope} hiện chưa có phòng học hoạt động để tổng hợp trạng thái và điện năng.`}
          action={
            <Button variant="primary" onClick={handleResetToDefault}>
              Quay về dữ liệu mẫu mặc định
            </Button>
          }
        />
      ) : (
        dashboard &&
        energy && (
          <>
            {/* Cảnh báo ngữ cảnh khi PARTIAL / UNKNOWN hoặc tiêu thụ vượt Baseline */}
            {energy.quality === 'PARTIAL' && (
              <Alert variant="warning" title="Dữ liệu quan sát thiếu một phần (PARTIAL)">
                Độ phủ dữ liệu hiện tại là <strong>{formatCoverage(energy.coveragePct)}</strong>.
                Theo quy tắc Energy Management, hệ thống không gán 0 kWh cho khoảng chưa quan sát;
                các chỉ số EcoClass, Tiết kiệm và Tỷ lệ tiết kiệm giữ giá trị <strong>N/A</strong>.
              </Alert>
            )}

            {energy.quality === 'UNKNOWN' && (
              <Alert variant="info" title="Chưa ghi nhận dữ liệu telemetry trong kỳ (UNKNOWN)">
                Độ phủ dữ liệu là <strong>{formatCoverage(energy.coveragePct)}</strong>. Baseline (
                <strong>{formatKwh(energy.baselineKwh)}</strong>) vẫn được ước tính từ lịch học và
                công suất snapshot; các chỉ số phụ thuộc telemetry hiển thị <strong>N/A</strong>.
              </Alert>
            )}

            {isNegativeSaved && (
              <Alert variant="warning" title="Tiêu thụ vượt mức Baseline theo lịch">
                Điện năng xác nhận ON đang cao hơn Baseline (
                <strong>{formatKwh(energy.savedKwh, { signed: true })}</strong>). Giá trị âm được
                giữ nguyên để phản ánh đúng thời gian bật thủ công hoặc ngoài lịch.
              </Alert>
            )}

            {/* 4 Thẻ KPI bám sát hoàn toàn schema EnergySummary */}
            <section aria-label="Chỉ số điện năng tổng quan" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {/* KPI 1: Baseline */}
              <Card tone="white" className="flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-heading text-xs font-bold uppercase tracking-wide text-[#18382E]">
                    Baseline (Theo lịch)
                  </span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-md border-[1.5px] border-[#141A17] bg-[#DCE7E0]">
                    <Zap className="h-4 w-4 text-[#18382E]" aria-hidden="true" />
                  </span>
                </div>
                <p
                  data-testid="kpi-baseline"
                  className="font-display text-3xl font-bold tracking-tight tabular-nums text-[#141A17]"
                >
                  {formatKwh(energy.baselineKwh)}
                </p>
                <p className="text-xs text-[#18382E]/85">
                  Ước tính khi thiết bị bật suốt lịch học (estimated)
                </p>
              </Card>

              {/* KPI 2: EcoClass */}
              <Card tone="white" className="flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-heading text-xs font-bold uppercase tracking-wide text-[#18382E]">
                    EcoClass (Xác nhận ON)
                  </span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-md border-[1.5px] border-[#141A17] bg-[#A5E8C5]">
                    <Activity className="h-4 w-4 text-[#18382E]" aria-hidden="true" />
                  </span>
                </div>
                <p
                  data-testid="kpi-ecoclass"
                  className="font-display text-3xl font-bold tracking-tight tabular-nums text-[#141A17]"
                >
                  {formatKwh(energy.ecoclassKwh)}
                </p>
                <p className="text-xs text-[#18382E]/85">
                  {energy.ecoclassKwh === null
                    ? 'Thiếu độ phủ quan sát — không thay bằng 0 kWh'
                    : 'Tính theo thời lượng thiết bị xác nhận ON'}
                </p>
              </Card>

              {/* KPI 3: Tiết kiệm điện */}
              <Card
                tone={isNegativeSaved ? 'white' : energy.savedKwh !== null ? 'mint' : 'white'}
                className={`flex flex-col justify-between gap-3 ${
                  isNegativeSaved ? 'bg-[#FEE2E2]/70' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-heading text-xs font-bold uppercase tracking-wide text-[#141A17]">
                    Điện năng tiết kiệm
                  </span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-md border-[1.5px] border-[#141A17] bg-[#FFFFFF]">
                    {isNegativeSaved ? (
                      <TrendingDown className="h-4 w-4 text-[#7F1D1D]" aria-hidden="true" />
                    ) : (
                      <TrendingUp className="h-4 w-4 text-[#18382E]" aria-hidden="true" />
                    )}
                  </span>
                </div>
                <p
                  data-testid="kpi-saved"
                  className={`font-display text-3xl font-bold tracking-tight tabular-nums ${
                    isNegativeSaved ? 'text-[#7F1D1D]' : 'text-[#141A17]'
                  }`}
                >
                  {formatKwh(energy.savedKwh, { signed: true })}
                </p>
                <p className="text-xs text-[#141A17]/85">
                  {isNegativeSaved
                    ? 'Tiêu thụ thực tế vượt Baseline (giữ dấu âm)'
                    : energy.savedKwh === null
                      ? 'Chưa đủ dữ liệu để tính chênh lệch'
                      : 'Chênh lệch Baseline − EcoClass (ước tính)'}
                </p>
              </Card>

              {/* KPI 4: Tỷ lệ tiết kiệm & Độ phủ */}
              <Card tone="white" className="flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-heading text-xs font-bold uppercase tracking-wide text-[#18382E]">
                    Tỷ lệ & Độ phủ
                  </span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-md border-[1.5px] border-[#141A17] bg-[#DCE7E0]">
                    <Gauge className="h-4 w-4 text-[#18382E]" aria-hidden="true" />
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-2">
                  <p
                    data-testid="kpi-saving-rate"
                    className={`font-display text-3xl font-bold tracking-tight tabular-nums ${
                      energy.savingRatePct !== null && energy.savingRatePct < 0
                        ? 'text-[#7F1D1D]'
                        : 'text-[#141A17]'
                    }`}
                  >
                    {formatSavingRate(energy.savingRatePct)}
                  </p>
                  <span data-testid="kpi-coverage" className="text-xs font-bold tabular-nums text-[#18382E]">
                    Phủ {formatCoverage(energy.coveragePct)}
                  </span>
                </div>

                <div className="space-y-1.5">
                  <div
                    role="progressbar"
                    aria-label="Độ phủ dữ liệu quan sát"
                    aria-valuenow={Math.round(energy.coveragePct)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="h-2.5 w-full overflow-hidden rounded-sm border-[1.5px] border-[#141A17] bg-[#F3F5F4]"
                  >
                    <div
                      className={`h-full ${
                        energy.quality === 'COMPLETE'
                          ? 'bg-[#18382E]'
                          : energy.quality === 'PARTIAL'
                            ? 'bg-[#D97706]'
                            : 'bg-[#94A3B8]'
                      }`}
                      style={{ width: `${Math.max(0, Math.min(100, energy.coveragePct))}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <DataQualityBadge quality={energy.quality} />
                    {isZeroBaseline && (
                      <span className="text-[11px] font-medium text-[#18382E]">Baseline = 0 → N/A</span>
                    )}
                  </div>
                </div>
              </Card>
            </section>

            {/* Khu vực Biểu đồ so sánh + Tổng hợp đội phòng */}
            <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="min-w-0 lg:col-span-2">
                <EnergyComparisonChart
                  series={comparisonSeries}
                  classrooms={classrooms}
                  overallQuality={energy.quality}
                />
              </div>
              <div className="min-w-0">
                <RoomFleetSummary rooms={dashboard.rooms} classrooms={classrooms} />
              </div>
            </section>

            {/* Bảng trạng thái phòng & thiết bị */}
            <section>
              <RoomStatusTable rooms={dashboard.rooms} classrooms={classrooms} />
            </section>
          </>
        )
      )}
    </div>
  );
}
