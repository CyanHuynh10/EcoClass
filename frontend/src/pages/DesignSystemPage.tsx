import { useState } from 'react';
import { Bell, CheckCircle2, Info, ShieldAlert, Sparkles } from 'lucide-react';
import { ECO_SWATCHES, ECO_TYPOGRAPHY } from '../tokens/designTokens';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  CommandStatusBadge,
  ConfirmDialog,
  ConnectionBadge,
  ControlModeBadge,
  DataQualityBadge,
  DataTable,
  EcoClassLogo,
  EmptyState,
  ErrorState,
  Input,
  PresenceBadge,
  ResourceStateBadge,
  Select,
  SkeletonBlock,
  SuccessState,
  useToast,
} from '../components/ui';

interface DemoRow {
  id: string;
  room: string;
  powerW: number;
  status: 'COMPLETE' | 'PARTIAL' | 'UNKNOWN';
}

const SAMPLE_TABLE_ROWS: DemoRow[] = [
  { id: 'sample-room-01', room: 'P101 — Giảng đường A1', powerW: 2400, status: 'COMPLETE' },
  { id: 'sample-room-02', room: 'P204 — Phòng thực hành IoT', powerW: 1850, status: 'PARTIAL' },
  { id: 'sample-room-03', room: 'P302 — Phòng chuyên đề Cloud', powerW: 1400, status: 'UNKNOWN' },
];

/** Trang duyệt Design System Eco-Neobrutalism (Phase 07 — chờ Cyan phê duyệt trước Phase 08) */
export function DesignSystemPage() {
  const { pushToast } = useToast();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sampleInput, setSampleInput] = useState('P101 — Giảng đường A1');

  return (
    <div className="space-y-6">
      <Alert variant="info" title="Bản đề xuất Design System Eco-Neobrutalism (Phase 07)">
        Trang này tổng hợp đầy đủ bảng màu, bộ chữ, đề xuất logo nguyên gốc và thư viện thành phần
        giao diện để Cyan ✨ duyệt cùng Dashboard trước khi triển khai các màn hình Phase 08.
      </Alert>

      {/* 1. Đề xuất Logo nguyên gốc */}
      <Card className="space-y-4">
        <CardHeader
          title="1. Đề xuất Logo nguyên gốc (cần Cyan duyệt)"
          subtitle="Biểu tượng kiến trúc phòng học kết hợp tia điện năng lượng xanh, không slogan, không văn bản trang trí thừa"
        />

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-[#141A17] bg-[#FFFFFF] p-6">
            <EcoClassLogo size="lg" tone="light" />
            <span className="text-xs font-semibold text-[#18382E]">Bản chính trên nền sáng</span>
          </div>

          <div className="flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-[#141A17] bg-[#18382E] p-6">
            <EcoClassLogo size="lg" tone="forest" />
            <span className="text-xs font-semibold text-[#A5E8C5]">Bản đảo trên nền Forest</span>
          </div>

          <div className="flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-[#141A17] bg-[#DCE7E0] p-6">
            <div className="flex items-center gap-4">
              <EcoClassLogo size="md" iconOnly tone="light" />
              <EcoClassLogo size="md" iconOnly tone="mono" />
            </div>
            <span className="text-xs font-semibold text-[#141A17]">
              Biểu tượng thu gọn (Sidebar / Đơn sắc)
            </span>
          </div>
        </div>
      </Card>

      {/* 2. Bảng màu chính thức */}
      <Card className="space-y-4">
        <CardHeader
          title="2. Bảng màu Eco-Neobrutalism (Light Mode)"
          subtitle="Tuân thủ đúng 6 mã màu nền tảng theo info.md mục 5"
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {ECO_SWATCHES.map((swatch) => (
            <div
              key={swatch.hex}
              className="flex items-stretch overflow-hidden rounded-lg border-2 border-[#141A17] bg-[#FFFFFF] shadow-[3px_3px_0px_#141A17]"
            >
              <div
                className="w-16 shrink-0 border-r-2 border-[#141A17]"
                style={{ backgroundColor: swatch.hex }}
                aria-hidden="true"
              />
              <div className="min-w-0 p-3">
                <p className="font-heading text-sm font-bold text-[#141A17]">{swatch.name}</p>
                <p className="font-mono text-xs font-semibold text-[#18382E]">{swatch.hex}</p>
                <p className="mt-1 text-xs text-[#141A17]/80">{swatch.usage}</p>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* 3. Typography & Trạng thái Font Assets */}
      <Card className="space-y-4">
        <CardHeader
          title="3. Hệ thống chữ (Typography)"
          subtitle="Ưu tiên SVN-Cintra (Tên/Hero), SVN-Merge (Heading), SVN-Oscine (Body)"
        />

        <Alert variant="warning" title="Ghi nhận minh bạch về tệp Font Assets">
          Trong mã nguồn repository <code>D:\Cyan\EcoClass</code> hiện chưa có tệp webfont (
          <code>.woff2/.otf</code>) cho bộ font SVN. CSS khai báo ưu tiên đúng tên{' '}
          <strong>SVN-Cintra</strong>, <strong>SVN-Merge</strong>, <strong>SVN-Oscine</strong> (hiển
          thị trực tiếp nếu máy đã cài sẵn font cục bộ) và dùng system font fallback tạm (
          <code>Segoe UI, system-ui, sans-serif</code>) cho môi trường khác; không tự đóng gói font
          ngoài repo hoặc tải font không rõ bản quyền.
        </Alert>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {Object.entries(ECO_TYPOGRAPHY).map(([role, spec]) => (
            <div
              key={role}
              className="rounded-lg border-2 border-[#141A17] bg-[#F3F5F4] p-4 space-y-2"
            >
              <span className="inline-block rounded border border-[#141A17] bg-[#FFFFFF] px-2 py-0.5 font-mono text-xs font-bold">
                {spec.targetFont}
              </span>
              <p
                style={{ fontFamily: spec.family }}
                className={
                  role === 'display'
                    ? 'text-3xl font-bold tracking-tight text-[#141A17]'
                    : role === 'heading'
                      ? 'text-xl font-bold text-[#141A17]'
                      : 'text-sm leading-relaxed text-[#141A17]'
                }
              >
                {role === 'display'
                  ? 'EcoClass · 35.3%'
                  : role === 'heading'
                    ? 'Quản lý năng lượng phòng học'
                    : 'Giám sát lịch học, hiện diện và điện năng ước tính theo múi giờ Asia/Ho_Chi_Minh.'}
              </p>
              <p className="text-xs text-[#18382E]">{spec.usage}</p>
            </div>
          ))}
        </div>
      </Card>

      {/* 4. Nút bấm & Tương tác Dialog / Toast */}
      <Card className="space-y-4">
        <CardHeader
          title="4. Nút bấm, Toast và Hộp thoại xác nhận"
          subtitle="Viền đậm 2px, hard shadow, trạng thái hover/active/focus/disabled và animation bấm nhẹ"
        />

        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary">Chính (Primary)</Button>
          <Button variant="accent" leftIcon={<Sparkles className="h-4 w-4" />}>
            Nhấn Mint (Accent)
          </Button>
          <Button variant="secondary">Phụ (Secondary)</Button>
          <Button variant="danger">Cảnh báo (Danger)</Button>
          <Button variant="ghost">Trong suốt (Ghost)</Button>
          <Button variant="primary" disabled>
            Vô hiệu hóa (Disabled)
          </Button>
          <Button variant="secondary" loading>
            Đang xử lý
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t-2 border-[#141A17]/15 pt-4">
          <Button
            variant="accent"
            size="sm"
            leftIcon={<Bell className="h-4 w-4" />}
            onClick={() =>
              pushToast({
                variant: 'success',
                title: 'Thông báo Toast thành công',
                description: 'Hỗ trợ aria-live và nút đóng bằng bàn phím.',
              })
            }
          >
            Thử Toast Thành công
          </Button>
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Info className="h-4 w-4" />}
            onClick={() =>
              pushToast({
                variant: 'warning',
                title: 'Cảnh báo độ phủ dữ liệu',
                description: 'Phòng P302 đang ở chế độ dự phòng lịch (SCHEDULE_FALLBACK).',
              })
            }
          >
            Thử Toast Cảnh báo
          </Button>
          <Button
            variant="danger"
            size="sm"
            leftIcon={<ShieldAlert className="h-4 w-4" />}
            onClick={() => setConfirmOpen(true)}
          >
            Mở Hộp thoại xác nhận
          </Button>
        </div>
      </Card>

      {/* 5. Toàn bộ Badge trạng thái (luôn có nhãn + icon) */}
      <Card className="space-y-4">
        <CardHeader
          title="5. Nhãn trạng thái theo OpenAPI Contract"
          subtitle="Mọi trạng thái đều kết hợp icon và văn bản tiếng Việt, không chỉ dựa vào màu sắc"
        />

        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-36 font-heading font-bold text-[#18382E]">DataQuality:</span>
            <DataQualityBadge quality="COMPLETE" />
            <DataQualityBadge quality="PARTIAL" />
            <DataQualityBadge quality="UNKNOWN" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-36 font-heading font-bold text-[#18382E]">ConnectionState:</span>
            <ConnectionBadge state="ONLINE" />
            <ConnectionBadge state="OFFLINE" />
            <ConnectionBadge state="UNKNOWN" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-36 font-heading font-bold text-[#18382E]">PresenceStatus:</span>
            <PresenceBadge status="PRESENT" />
            <PresenceBadge status="ABSENT" />
            <PresenceBadge status="UNKNOWN" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-36 font-heading font-bold text-[#18382E]">ControlMode:</span>
            <ControlModeBadge mode="AUTOMATIC" />
            <ControlModeBadge mode="MANUAL_OVERRIDE" />
            <ControlModeBadge mode="SCHEDULE_FALLBACK" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-36 font-heading font-bold text-[#18382E]">ResourceState:</span>
            <ResourceStateBadge state="ON" />
            <ResourceStateBadge state="OFF" />
            <ResourceStateBadge state="UNKNOWN" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-36 font-heading font-bold text-[#18382E]">CommandStatus:</span>
            <CommandStatusBadge status="ACKNOWLEDGED" />
            <CommandStatusBadge status="PENDING" />
            <CommandStatusBadge status="PARTIAL" />
            <CommandStatusBadge status="TIMED_OUT" />
            <CommandStatusBadge status="ERROR" />
            <CommandStatusBadge status="SUPERSEDED" />
          </div>
        </div>
      </Card>

      {/* 6. Biểu mẫu & Bảng dữ liệu */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card className="space-y-4">
          <CardHeader title="6. Ô nhập liệu và Bộ chọn" />
          <Input
            label="Tên phòng học"
            value={sampleInput}
            onChange={(e) => setSampleInput(e.target.value)}
            hint="Ví dụ: P101 — Giảng đường A1"
          />
          <Input
            label="Công suất định mức (W) — Ví dụ lỗi"
            defaultValue="-50"
            error="Công suất định mức phải lớn hơn 0 W."
          />
          <Select
            label="Độ chi tiết báo cáo"
            defaultValue="DAY"
            options={[
              { value: 'DAY', label: 'Theo ngày (DAY)' },
              { value: 'WEEK', label: 'Theo tuần (WEEK — Thứ Hai 00:00 VN)' },
              { value: 'MONTH', label: 'Theo tháng (MONTH)' },
            ]}
          />
        </Card>

        <Card className="space-y-4">
          <CardHeader title="7. Bảng dữ liệu mẫu" />
          <DataTable
            caption="Bảng mẫu phòng học Design System"
            rows={SAMPLE_TABLE_ROWS}
            getRowKey={(row) => row.id}
            columns={[
              {
                key: 'room',
                header: 'Phòng học',
                render: (row) => <span className="font-semibold">{row.room}</span>,
              },
              {
                key: 'powerW',
                header: 'Công suất (W)',
                align: 'right',
                render: (row) => <span className="tabular-nums font-mono">{row.powerW} W</span>,
              },
              {
                key: 'status',
                header: 'Chất lượng',
                render: (row) => <DataQualityBadge quality={row.status} />,
              },
            ]}
          />
        </Card>
      </div>

      {/* 8. Inline Alerts & Các trạng thái UI bắt buộc */}
      <Card className="space-y-4">
        <CardHeader
          title="8. Inline Alert & Trạng thái Loading / Empty / Error / Success"
          subtitle="Đáp ứng đầy đủ 4 trạng thái chuẩn của hệ thống EcoClass"
        />

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Alert variant="success" title="Success Inline Alert">
            Cấu hình đã được đồng bộ và xác nhận thành công.
          </Alert>
          <Alert variant="error" title="Error Inline Alert" correlationId="corr-ds-sample-01">
            Yêu cầu bị từ chối do xung đột revision (REVISION_CONFLICT).
          </Alert>
        </div>

        <SuccessState
          title="Success State Banner"
          description="Tất cả thiết bị trong phòng đã phản hồi ACKNOWLEDGED đúng trạng thái đích."
          action={
            <span className="inline-flex items-center gap-1 text-xs font-bold text-[#18382E]">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Sẵn sàng
            </span>
          }
        />

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card tone="white" className="space-y-3">
            <p className="font-heading text-xs font-bold uppercase text-[#18382E]">
              Loading Skeleton
            </p>
            <SkeletonBlock className="h-5 w-32" />
            <SkeletonBlock className="h-10 w-full" />
            <SkeletonBlock className="h-4 w-40" />
          </Card>

          <EmptyState
            title="Empty State"
            description="Không có bản ghi phù hợp trong khoảng thời gian đã chọn."
          />

          <ErrorState
            title="Error State"
            message="Không thể tải dữ liệu từ dịch vụ nguồn."
            code="UPSTREAM_UNAVAILABLE"
            correlationId="corr-ds-err-02"
          />
        </div>
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        tone="danger"
        title="Xác nhận hủy điều khiển thủ công?"
        description="Hệ thống sẽ kết thúc override hiện tại và đánh giá lại trạng thái thiết bị theo lịch học cùng dữ liệu hiện diện."
        confirmLabel="Xác nhận hủy"
        cancelLabel="Giữ nguyên"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          pushToast({
            variant: 'info',
            title: 'Đã đóng hộp thoại mẫu',
            description: 'Đây là thao tác minh họa Design System (chưa gọi API).',
          });
        }}
      />
    </div>
  );
}
