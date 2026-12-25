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
import { Info } from 'lucide-react';
import { ECO_PALETTE } from '../../tokens/designTokens';
import type { Classroom, DataQuality, EnergyResult } from '../../types/contract';
import { formatCoverage, formatKwh, formatSavingRate } from '../../utils/format';
import { Card, CardHeader, DataQualityBadge } from '../ui';

interface ChartDatum {
  roomId: string;
  label: string;
  baselineKwh: number;
  ecoclassKwh: number | null;
  savedKwh: number | null;
  savingRatePct: number | null;
  coveragePct: number;
  quality: DataQuality;
}

export interface EnergyComparisonChartProps {
  series: EnergyResult | null;
  classrooms: Classroom[];
  overallQuality: DataQuality;
}

function resolveShortRoomLabel(roomId: string | null, classrooms: Classroom[]): string {
  if (!roomId) return 'Tổng hợp';
  const found = classrooms.find((c) => c.roomId === roomId);
  if (!found) return roomId;
  const prefix = found.name.split('—')[0]?.trim();
  return prefix || found.name;
}

function ComparisonTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: ChartDatum }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;

  return (
    <div className="rounded-md border-2 border-[#141A17] bg-[#FFFFFF] p-3 shadow-[4px_4px_0px_#141A17] text-xs text-[#141A17] space-y-1.5">
      <p className="font-heading text-sm font-bold text-[#141A17]">{item.label}</p>
      <div className="space-y-1 tabular-nums">
        <p>
          Baseline (theo lịch): <strong>{formatKwh(item.baselineKwh)}</strong>
        </p>
        <p>
          EcoClass (xác nhận ON): <strong>{formatKwh(item.ecoclassKwh)}</strong>
        </p>
        <p>
          Tiết kiệm:{' '}
          <strong className={item.savedKwh !== null && item.savedKwh < 0 ? 'text-[#7F1D1D]' : ''}>
            {formatKwh(item.savedKwh, { signed: true })}
          </strong>
        </p>
        <p>
          Tỷ lệ tiết kiệm: <strong>{formatSavingRate(item.savingRatePct)}</strong> · Độ phủ:{' '}
          <strong>{formatCoverage(item.coveragePct)}</strong>
        </p>
      </div>
      <p className="text-[11px] text-[#18382E]/85">Ước tính từ dữ liệu mô phỏng ({item.quality})</p>
    </div>
  );
}

/** Biểu đồ so sánh Baseline vs EcoClass theo từng phòng — giữ nguyên null/N/A, không vẽ cột 0 giả */
export function EnergyComparisonChart({
  series,
  classrooms,
  overallQuality,
}: EnergyComparisonChartProps) {
  const data: ChartDatum[] = (series?.items ?? []).map((row) => ({
    roomId: row.roomId ?? 'total',
    label: resolveShortRoomLabel(row.roomId, classrooms),
    baselineKwh: row.values.baselineKwh,
    ecoclassKwh: row.values.ecoclassKwh,
    savedKwh: row.values.savedKwh,
    savingRatePct: row.values.savingRatePct,
    coveragePct: row.values.coveragePct,
    quality: row.values.quality,
  }));

  const missingRooms = data.filter((d) => d.ecoclassKwh === null);

  return (
    <Card className="flex flex-col gap-4">
      <CardHeader
        title="So sánh Baseline và EcoClass theo phòng (kWh ước tính)"
        subtitle="Cùng tập thiết bị, công suất định mức và cửa sổ thời gian Asia/Ho_Chi_Minh"
        action={<DataQualityBadge quality={overallQuality} />}
      />

      {data.length === 0 ? (
        <div className="flex h-64 items-center justify-center rounded-md border-2 border-dashed border-[#141A17]/40 bg-[#F3F5F4] p-4 text-center text-sm text-[#18382E]">
          {series === null
            ? 'N/A — Nguồn dữ liệu hiện tại không cung cấp chuỗi so sánh theo phòng.'
            : 'Chưa có chuỗi dữ liệu so sánh cho phạm vi hiện tại.'}
        </div>
      ) : (
        <div className="h-64 w-full min-w-0" aria-label="Biểu đồ cột so sánh Baseline và EcoClass">
          <ResponsiveContainer width="100%" height={256} minWidth={260}>
            <BarChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 4 }} barGap={6}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(20, 26, 23, 0.16)" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: ECO_PALETTE.ink, fontSize: 12, fontWeight: 600 }}
                axisLine={{ stroke: ECO_PALETTE.ink, strokeWidth: 2 }}
                tickLine={false}
              />
              <YAxis
                unit=" kWh"
                width={66}
                tick={{ fill: ECO_PALETTE.ink, fontSize: 12 }}
                axisLine={{ stroke: ECO_PALETTE.ink, strokeWidth: 2 }}
                tickLine={false}
              />
              <Tooltip content={<ComparisonTooltip />} cursor={{ fill: 'rgba(220, 231, 224, 0.55)' }} />
              <Legend
                wrapperStyle={{ fontSize: 12, paddingTop: 8 }}
                formatter={(value: string) => (
                  <span className="font-semibold text-[#141A17]">{value}</span>
                )}
              />
              <Bar
                dataKey="baselineKwh"
                name="Baseline (theo lịch)"
                fill={ECO_PALETTE.forest}
                stroke={ECO_PALETTE.ink}
                strokeWidth={2}
                radius={[4, 4, 0, 0]}
                maxBarSize={44}
              />
              <Bar
                dataKey="ecoclassKwh"
                name="EcoClass (xác nhận ON)"
                fill={ECO_PALETTE.mint}
                stroke={ECO_PALETTE.ink}
                strokeWidth={2}
                radius={[4, 4, 0, 0]}
                maxBarSize={44}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {missingRooms.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border-[1.5px] border-[#141A17] bg-[#FEF0C7] px-3 py-2 text-xs text-[#78350F]"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Các phòng thiếu dữ liệu quan sát ({missingRooms.map((r) => r.label).join(', ')}) giữ giá
            trị <strong>EcoClass = N/A</strong> (không vẽ cột 0 kWh giả). Baseline vẫn phản ánh theo
            lịch học và công suất snapshot.
          </span>
        </div>
      )}
    </Card>
  );
}
