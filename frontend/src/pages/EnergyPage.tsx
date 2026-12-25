import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  Download,
  FileSpreadsheet,
  Gauge,
  Play,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAppContext } from '../context/appContext';
import { AdapterError, type MockEnergyJobMode } from '../services';
import type {
  Classroom,
  EnergyResult,
  EnergyRow,
  ReportGranularity,
  ReportJob,
} from '../types/contract';
import {
  formatCoverage,
  formatDateTimeVN,
  formatKwh,
  formatSavingRate,
} from '../utils/format';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  DataQualityBadge,
  DataTable,
  EmptyState,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
  StatusBadge,
  useToast,
} from '../components/ui';

const ENERGY_MOCK_MODES: ReadonlyArray<{ value: MockEnergyJobMode; label: string }> = [
  { value: 'complete', label: 'COMPLETE — Đầy đủ dữ liệu, tiết kiệm dương' },
  { value: 'partial', label: 'PARTIAL — Thiếu dữ liệu quan sát (EcoClass/Saved = N/A)' },
  { value: 'unknown', label: 'UNKNOWN — Chưa có telemetry (Baseline > 0, Coverage 0%)' },
  { value: 'negative', label: 'COMPLETE — Tiêu thụ vượt Baseline (giữ dấu âm)' },
  { value: 'zero_baseline', label: 'COMPLETE — Baseline = 0 (Saving Rate = N/A)' },
  { value: 'failed_timeout', label: 'Job thất bại — REPORT_TIMEOUT (60s)' },
  { value: 'failed_scan_limit', label: 'Job thất bại — SCAN_LIMIT_EXCEEDED (10 MiB)' },
];

export function EnergyPage() {
  const {
    adapter,
    scope,
    handleAuthError,
    mockEnergyJobMode,
    setMockEnergyJobMode,
  } = useAppContext();
  const { pushToast } = useToast();

  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [fromDate, setFromDate] = useState('2026-12-18');
  const [toDate, setToDate] = useState('2026-12-24');
  const [granularity, setGranularity] = useState<ReportGranularity>('DAY');
  const [selectedRoomId, setSelectedRoomId] = useState<string>('ALL');

  const [job, setJob] = useState<ReportJob | null>(null);
  const [result, setResult] = useState<EnergyResult | null>(null);
  const [rows, setRows] = useState<EnergyRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [downloadingCsv, setDownloadingCsv] = useState(false);
  const [errorInfo, setErrorInfo] = useState<{
    message: string;
    code?: string;
    correlationId?: string;
  } | null>(null);

  const pollTimerRef = useRef<number | null>(null);
  const reportRequest = useRef(0);
  const isMock = adapter.mode === 'mock';

  useEffect(() => {
    let active = true;
    setRunning(false);
    setJob(null);
    setResult(null);
    setRows([]);
    setNextCursor(null);
    setErrorInfo(null);
    adapter
      .listClassrooms({ scope, limit: 100 })
      .then((page) => {
        if (active) setClassrooms(page.items);
      })
      .catch((err) => handleAuthError(err));
    return () => {
      active = false;
      reportRequest.current += 1;
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
      }
    };
  }, [adapter, scope, handleAuthError]);

  const roomNameMap = useMemo(
    () => new Map(classrooms.map((c) => [c.roomId, c.name])),
    [classrooms],
  );

  const pollReportJob = useCallback(
    (createdJob: ReportJob, request: number) => {
      const deadline = Date.now() + 60_000;
      const tick = async () => {
        if (reportRequest.current !== request) return;
        try {
          const updated = await adapter.getEnergyReportJob(createdJob.jobId, scope);
          if (reportRequest.current !== request) return;
          setJob(updated);

          if (updated.status === 'PENDING' || updated.status === 'RUNNING') {
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
              setRunning(false);
              setErrorInfo({
                code: 'POLL_TIMEOUT',
                message: `Đã dừng theo dõi sau 60 giây. Trạng thái gần nhất của báo cáo là ${updated.status}.`,
                correlationId: updated.correlationId,
              });
              return;
            }
            pollTimerRef.current = window.setTimeout(tick, Math.min(remaining, 1_500));
            return;
          }

          if (updated.status === 'FAILED') {
            setRunning(false);
            setErrorInfo({
              message: `Truy vấn báo cáo năng lượng thất bại với mã lỗi ${updated.errorCode ?? 'ATHENA_QUERY_FAILED'}.`,
              code: updated.errorCode ?? 'REPORT_FAILED',
              correlationId: updated.correlationId,
            });
            return;
          }

          // SUCCEEDED -> tải trang đầu EnergyResult
          const res = await adapter.getEnergyResult(updated.jobId, { scope, limit: 25 });
          if (reportRequest.current !== request) return;
          setResult(res);
          setRows(res.items);
          setNextCursor(res.nextCursor);
          setRunning(false);
          pushToast({
            variant: 'success',
            title: 'Hoàn tất tổng hợp báo cáo năng lượng',
            description: `Job ${updated.jobId} · Chất lượng ${res.totals.quality}`,
          });
        } catch (err) {
          if (reportRequest.current !== request) return;
          setRunning(false);
          if (handleAuthError(err)) return;
          if (err instanceof AdapterError) {
            setErrorInfo({
              message: err.message,
              code: err.code,
              correlationId: err.correlationId,
            });
          } else {
            setErrorInfo({ message: 'Lỗi khi kiểm tra tiến trình báo cáo.', code: 'POLL_ERROR' });
          }
        }
      };

      pollTimerRef.current = window.setTimeout(tick, 280);
    },
    [adapter, scope, handleAuthError, pushToast],
  );

  const handleRunReport = async (event: FormEvent) => {
    event.preventDefault();
    const request = ++reportRequest.current;
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
    }
    setJob(null);
    setErrorInfo(null);
    setResult(null);
    setRows([]);
    setNextCursor(null);

    const fromIso = new Date(`${fromDate}T00:00:00+07:00`).toISOString();
    const toIso = new Date(`${toDate}T23:59:59+07:00`).toISOString();

    setRunning(true);
    try {
      const created = await adapter.createEnergyReport({
        scope,
        from: fromIso,
        to: toIso,
        granularity,
        roomIds: selectedRoomId !== 'ALL' ? [selectedRoomId] : undefined,
      });
      if (reportRequest.current !== request) return;
      setJob(created);
      pollReportJob(created, request);
    } catch (err) {
      if (reportRequest.current !== request) return;
      setRunning(false);
      if (handleAuthError(err)) return;
      if (err instanceof AdapterError) {
        setErrorInfo({ message: err.message, code: err.code, correlationId: err.correlationId });
      } else {
        setErrorInfo({ message: 'Không thể khởi tạo báo cáo năng lượng.', code: 'UNKNOWN_ERROR' });
      }
    }
  };

  const handleLoadMore = async () => {
    if (!job || !nextCursor) return;
    const request = reportRequest.current;
    setLoadingMore(true);
    try {
      const page = await adapter.getEnergyResult(job.jobId, {
        scope,
        cursor: nextCursor,
        limit: 25,
      });
      if (request !== reportRequest.current) return;
      setRows((prev) => [...prev, ...page.items]);
      setNextCursor(page.nextCursor);
    } catch (err) {
      if (handleAuthError(err)) return;
      pushToast({
        variant: 'error',
        title: 'Không thể tải thêm dòng kết quả',
        description: err instanceof AdapterError ? err.message : 'Lỗi không xác định.',
      });
    } finally {
      setLoadingMore(false);
    }
  };

  const handleDownloadCsv = async () => {
    if (!job || job.status !== 'SUCCEEDED') return;
    setDownloadingCsv(true);
    try {
      const csvText = await adapter.downloadEnergyCsv(job.jobId, scope);
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `ecoclass-energy-${job.jobId}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      pushToast({
        variant: 'success',
        title: 'Đã xuất tệp CSV báo cáo',
        description: isMock
          ? `Tệp ecoclass-energy-${job.jobId}.csv chứa dữ liệu mô phỏng (Mock Mode).`
          : `Đã tải tệp ecoclass-energy-${job.jobId}.csv từ kết quả cố định của job.`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      pushToast({
        variant: 'error',
        title: 'Không thể tải tệp CSV',
        description: err instanceof AdapterError ? `[${err.code}] ${err.message}` : 'Lỗi không xác định.',
      });
    } finally {
      setDownloadingCsv(false);
    }
  };

  const chartData = useMemo(
    () =>
      rows.map((row) => ({
        label: row.roomId ? (roomNameMap.get(row.roomId) ?? row.roomId) : 'Tổng hợp',
        baselineKwh: row.values.baselineKwh,
        ecoclassKwh: row.values.ecoclassKwh,
      })),
    [rows, roomNameMap],
  );

  const totals = result?.totals ?? null;
  const isNegative = totals !== null && totals.savedKwh !== null && totals.savedKwh < 0;

  return (
    <div className="space-y-5">
      {isMock && (
        <Alert variant="info" title="Báo cáo năng lượng mô phỏng cục bộ (Mock Mode)">
          Mọi số liệu kWh và tệp CSV xuất tại Phase 08 đều là{' '}
          <strong>điện năng ước tính mô phỏng theo OpenAPI Contract</strong>, không gọi AWS Athena
          và không thay thế minh chứng truy vấn AWS.
        </Alert>
      )}

      {/* Biểu mẫu lọc & khởi tạo ReportJob bất đồng bộ */}
      <Card className="space-y-4">
        <CardHeader
          title="Truy vấn báo cáo năng lượng bất đồng bộ"
          subtitle="Phạm vi tối đa 90 ngày; tuần (WEEK) bắt đầu Thứ Hai 00:00 Asia/Ho_Chi_Minh, biên cắt [from, to)."
        />

        <form onSubmit={(e) => void handleRunReport(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Input
              id="energy-from-date"
              label="Từ ngày (Asia/Ho_Chi_Minh)"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
            <Input
              id="energy-to-date"
              label="Đến ngày (tối đa 90 ngày)"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
            <Select
              id="energy-granularity"
              label="Độ chi tiết (Granularity)"
              value={granularity}
              onChange={(e) => setGranularity(e.target.value as ReportGranularity)}
              options={[
                { value: 'DAY', label: 'Theo ngày (DAY)' },
                { value: 'WEEK', label: 'Theo tuần (WEEK — Thứ Hai 00:00)' },
                { value: 'MONTH', label: 'Theo tháng (MONTH)' },
              ]}
            />
            <Select
              id="energy-room-select"
              label="Lọc phòng học"
              value={selectedRoomId}
              onChange={(e) => setSelectedRoomId(e.target.value)}
              options={[
                { value: 'ALL', label: 'Tất cả phòng hoạt động' },
                ...classrooms.map((c) => ({ value: c.roomId, label: c.name })),
              ]}
            />
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3 border-t-2 border-[#141A17]/15 pt-3">
            {isMock ? (
              <Select
                id="energy-mock-mode"
                label="Kịch bản chất lượng dữ liệu (Mock Mode)"
                value={mockEnergyJobMode}
                onChange={(e) => setMockEnergyJobMode(e.target.value as MockEnergyJobMode)}
                options={ENERGY_MOCK_MODES}
                className="min-w-[320px]"
              />
            ) : (
              <span className="text-xs text-[#18382E]">
                Giới hạn hệ thống: Athena 10 MiB/query · CSV tối đa 10.000 dòng.
              </span>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="submit"
                variant="primary"
                leftIcon={<Play className="h-4 w-4" />}
                loading={running}
              >
                Tạo báo cáo
              </Button>
              <Button
                type="button"
                variant="accent"
                leftIcon={<Download className="h-4 w-4" />}
                disabled={!job || job.status !== 'SUCCEEDED'}
                loading={downloadingCsv}
                onClick={() => void handleDownloadCsv()}
              >
                {isMock ? 'Tải CSV (Mô phỏng)' : 'Tải CSV'}
              </Button>
            </div>
          </div>
        </form>
      </Card>

      {/* Trạng thái Job bất đồng bộ */}
      {job && (
        <Card tone="sage" className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <FileSpreadsheet className="h-4 w-4 text-[#18382E]" aria-hidden="true" />
            <span className="font-mono font-bold text-[#141A17]">{job.jobId}</span>
            <StatusBadge
              tone={
                job.status === 'SUCCEEDED'
                  ? 'mint'
                  : job.status === 'FAILED'
                    ? 'danger'
                    : 'warning'
              }
              label={`Job: ${job.status}`}
            />
            <span className="text-[#18382E]">
              Scope: <strong>{job.query.scope}</strong> · Tạo lúc {formatDateTimeVN(job.createdAt)}
            </span>
          </div>
          <span className="font-mono text-[11px] text-[#18382E]">
            correlationId: {job.correlationId}
          </span>
        </Card>
      )}

      {/* Trạng thái tải / lỗi / kết quả */}
      {running ? (
        <Card className="space-y-3" role="status" aria-label="Đang tổng hợp báo cáo năng lượng">
          <SkeletonBlock className="h-6 w-64" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <SkeletonBlock className="h-24 w-full" />
            <SkeletonBlock className="h-24 w-full" />
            <SkeletonBlock className="h-24 w-full" />
            <SkeletonBlock className="h-24 w-full" />
          </div>
          <SkeletonBlock className="h-60 w-full" />
        </Card>
      ) : errorInfo ? (
        <ErrorState
          title="Truy vấn báo cáo năng lượng không thành công"
          message={errorInfo.message}
          code={errorInfo.code}
          correlationId={errorInfo.correlationId}
        />
      ) : !result || !totals ? (
        <EmptyState
          title="Chưa có báo cáo nào được chạy"
          description="Chọn khoảng thời gian, độ chi tiết (DAY/WEEK/MONTH) và nhấn 'Tạo báo cáo' để chạy luồng async job theo contract."
        />
      ) : (
        <>
          {/* 4 thẻ KPI năng lượng */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-heading text-xs font-bold uppercase text-[#18382E]">
                  Baseline (Ước tính)
                </span>
                <Zap className="h-4 w-4 text-[#18382E]" aria-hidden="true" />
              </div>
              <p data-testid="energy-baseline" className="font-display text-3xl font-bold tabular-nums">
                {formatKwh(totals.baselineKwh)}
              </p>
              <p className="text-xs text-[#18382E]/80">Bật thiết bị suốt lịch học</p>
            </Card>

            <Card className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-heading text-xs font-bold uppercase text-[#18382E]">
                  EcoClass (Xác nhận ON)
                </span>
                <Activity className="h-4 w-4 text-[#18382E]" aria-hidden="true" />
              </div>
              <p data-testid="energy-ecoclass" className="font-display text-3xl font-bold tabular-nums">
                {formatKwh(totals.ecoclassKwh)}
              </p>
              <p className="text-xs text-[#18382E]/80">
                {totals.ecoclassKwh === null
                  ? 'Không suy diễn Unknown = 0'
                  : 'Tổng điện năng xác nhận ON'}
              </p>
            </Card>

            <Card tone={isNegative ? 'white' : 'mint'} className={`space-y-2 ${isNegative ? 'bg-[#FEE2E2]/70' : ''}`}>
              <div className="flex items-center justify-between">
                <span className="font-heading text-xs font-bold uppercase text-[#141A17]">
                  Tiết kiệm điện
                </span>
                {isNegative ? (
                  <TrendingDown className="h-4 w-4 text-[#7F1D1D]" aria-hidden="true" />
                ) : (
                  <TrendingUp className="h-4 w-4 text-[#18382E]" aria-hidden="true" />
                )}
              </div>
              <p
                data-testid="energy-saved"
                className={`font-display text-3xl font-bold tabular-nums ${isNegative ? 'text-[#7F1D1D]' : ''}`}
              >
                {formatKwh(totals.savedKwh, { signed: true })}
              </p>
              <p className="text-xs text-[#141A17]/80">
                {isNegative ? 'Tiêu thụ vượt Baseline (giữ dấu âm)' : 'Baseline − EcoClass'}
              </p>
            </Card>

            <Card className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-heading text-xs font-bold uppercase text-[#18382E]">
                  Tỷ lệ & Chất lượng
                </span>
                <Gauge className="h-4 w-4 text-[#18382E]" aria-hidden="true" />
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <p data-testid="energy-rate" className="font-display text-3xl font-bold tabular-nums">
                  {formatSavingRate(totals.savingRatePct)}
                </p>
                <span className="text-xs font-bold tabular-nums text-[#18382E]">
                  Phủ {formatCoverage(totals.coveragePct)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <DataQualityBadge quality={totals.quality} />
                {totals.baselineKwh === 0 && (
                  <span className="text-[11px] font-semibold text-[#18382E]">Baseline 0 → N/A</span>
                )}
              </div>
            </Card>
          </section>

          {/* Biểu đồ so sánh Baseline vs EcoClass */}
          <Card className="space-y-3">
            <CardHeader
              title="Biểu đồ so sánh Baseline và EcoClass"
              subtitle={`Múi giờ ${result.timezone} · Kỳ ${formatDateTimeVN(result.from)} → ${formatDateTimeVN(result.to)}`}
            />
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#141A17" strokeOpacity={0.18} />
                  <XAxis dataKey="label" tick={{ fill: '#141A17', fontSize: 12 }} />
                  <YAxis unit=" kWh" tick={{ fill: '#141A17', fontSize: 12 }} />
                  <Tooltip />
                  <Legend />
                  <Bar
                    dataKey="baselineKwh"
                    name="Baseline (kWh)"
                    fill="#18382E"
                    stroke="#141A17"
                    strokeWidth={1.5}
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="ecoclassKwh"
                    name="EcoClass (kWh)"
                    fill="#A5E8C5"
                    stroke="#141A17"
                    strokeWidth={1.5}
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          {/* Bảng chi tiết EnergyRow */}
          <DataTable
            caption="Bảng chi tiết điện năng ước tính"
            rows={rows}
            getRowKey={(r, ) => `${r.from}-${r.roomId ?? 'all'}-${r.deviceId ?? 'all'}`}
            columns={[
              {
                key: 'target',
                header: 'Phòng / Thiết bị',
                render: (r) => (
                  <div>
                    <p className="font-heading font-bold text-[#141A17]">
                      {r.roomId ? (roomNameMap.get(r.roomId) ?? r.roomId) : 'Tổng hợp toàn phạm vi'}
                    </p>
                    {r.deviceId && <p className="font-mono text-xs text-[#18382E]">{r.deviceId}</p>}
                  </div>
                ),
              },
              {
                key: 'baseline',
                header: 'Baseline',
                align: 'right',
                render: (r) => <span className="tabular-nums font-semibold">{formatKwh(r.values.baselineKwh)}</span>,
              },
              {
                key: 'ecoclass',
                header: 'EcoClass',
                align: 'right',
                render: (r) => <span className="tabular-nums font-semibold">{formatKwh(r.values.ecoclassKwh)}</span>,
              },
              {
                key: 'saved',
                header: 'Tiết kiệm',
                align: 'right',
                render: (r) => (
                  <span
                    className={`tabular-nums font-bold ${
                      r.values.savedKwh !== null && r.values.savedKwh < 0
                        ? 'text-[#7F1D1D]'
                        : 'text-[#18382E]'
                    }`}
                  >
                    {formatKwh(r.values.savedKwh, { signed: true })}
                  </span>
                ),
              },
              {
                key: 'rate',
                header: 'Tỷ lệ (%)',
                align: 'right',
                render: (r) => <span className="tabular-nums">{formatSavingRate(r.values.savingRatePct)}</span>,
              },
              {
                key: 'quality',
                header: 'Chất lượng & Độ phủ',
                render: (r) => (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <DataQualityBadge quality={r.values.quality} />
                    <span className="text-xs tabular-nums text-[#18382E]">
                      {formatCoverage(r.values.coveragePct)}
                    </span>
                  </div>
                ),
              },
            ]}
          />

          {nextCursor && (
            <div className="flex justify-center">
              <Button variant="secondary" loading={loadingMore} onClick={() => void handleLoadMore()}>
                Tải thêm dữ liệu báo cáo
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
