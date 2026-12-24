import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Info,
  RefreshCw,
  RotateCcw,
  ScrollText,
  ShieldAlert,
} from 'lucide-react';
import { useAppContext } from '../context/appContext';
import { AdapterError } from '../services';
import type {
  Activity,
  ActivityCategory,
  ActivitySeverity,
  Classroom,
} from '../types/contract';
import { formatDateTimeVN } from '../utils/format';
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
  StatusBadge,
} from '../components/ui';

type ActivityTab = 'activity' | 'alerts';

const CATEGORIES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'ALL', label: 'Tất cả nhóm sự kiện' },
  { value: 'COMMAND', label: 'Điều khiển (COMMAND)' },
  { value: 'PRESENCE', label: 'Hiện diện (PRESENCE)' },
  { value: 'SCHEDULE', label: 'Lịch học (SCHEDULE)' },
  { value: 'ENERGY', label: 'Năng lượng (ENERGY)' },
  { value: 'SIMULATION', label: 'Mô phỏng (SIMULATION)' },
  { value: 'SETTINGS', label: 'Cài đặt (SETTINGS)' },
  { value: 'AUTH', label: 'Xác thực (AUTH)' },
  { value: 'SYSTEM', label: 'Hệ thống (SYSTEM)' },
];

function SeverityBadge({ severity }: { severity: ActivitySeverity }) {
  switch (severity) {
    case 'ERROR':
      return (
        <StatusBadge tone="danger" label="Lỗi (ERROR)" icon={<AlertCircle className="h-3.5 w-3.5" />} />
      );
    case 'WARNING':
      return (
        <StatusBadge
          tone="warning"
          label="Cảnh báo (WARNING)"
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
        />
      );
    case 'INFO':
      return <StatusBadge tone="info" label="Thông tin (INFO)" icon={<Info className="h-3.5 w-3.5" />} />;
  }
}

export function ActivityPage() {
  const { adapter, scope, handleAuthError } = useAppContext();

  const [tab, setTab] = useState<ActivityTab>('activity');
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [items, setItems] = useState<Activity[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorInfo, setErrorInfo] = useState<{
    message: string;
    code?: string;
    correlationId?: string;
  } | null>(null);

  // Bộ lọc theo contract
  const [roomId, setRoomId] = useState('ALL');
  const [category, setCategory] = useState('ALL');
  const [severity, setSeverity] = useState('ALL');
  const [keyword, setKeyword] = useState('');

  useEffect(() => {
    let active = true;
    adapter
      .listClassrooms({ scope, limit: 100 })
      .then((res) => {
        if (active) setClassrooms(res.items);
      })
      .catch((err) => handleAuthError(err));
    return () => {
      active = false;
    };
  }, [adapter, scope, handleAuthError]);

  const loadPage = useCallback(
    async (cursor?: string, append = false) => {
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setErrorInfo(null);
      }

      try {
        const common = {
          scope,
          cursor,
          limit: 5,
          roomId: roomId !== 'ALL' ? roomId : undefined,
          category: category !== 'ALL' ? (category as ActivityCategory) : undefined,
          q: keyword.trim() || undefined,
        };

        const page =
          tab === 'alerts'
            ? await adapter.listAlerts(common)
            : await adapter.listActivity({
                ...common,
                severity: severity !== 'ALL' ? (severity as ActivitySeverity) : undefined,
              });

        setItems((prev) => (append ? [...prev, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
      } catch (err) {
        if (handleAuthError(err)) return;
        if (err instanceof AdapterError) {
          setErrorInfo({ message: err.message, code: err.code, correlationId: err.correlationId });
        } else {
          setErrorInfo({ message: 'Không thể tải nhật ký hoạt động.', code: 'UNKNOWN_ERROR' });
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [adapter, scope, tab, roomId, category, severity, keyword, handleAuthError],
  );

  useEffect(() => {
    void loadPage(undefined, false);
  }, [loadPage]);

  const roomNameMap = useMemo(
    () => new Map(classrooms.map((c) => [c.roomId, c.name])),
    [classrooms],
  );

  const resetFilters = () => {
    setRoomId('ALL');
    setCategory('ALL');
    setSeverity('ALL');
    setKeyword('');
  };

  return (
    <div className="space-y-5">
      {/* Chuyển đổi tab Nhật ký vs Cảnh báo & Lỗi */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Chế độ xem nhật ký" className="inline-flex gap-2">
          <Button
            role="tab"
            aria-selected={tab === 'activity'}
            variant={tab === 'activity' ? 'primary' : 'secondary'}
            size="sm"
            leftIcon={<ScrollText className="h-4 w-4" />}
            onClick={() => setTab('activity')}
          >
            Nhật ký hoạt động (Activity)
          </Button>
          <Button
            role="tab"
            aria-selected={tab === 'alerts'}
            variant={tab === 'alerts' ? 'primary' : 'secondary'}
            size="sm"
            leftIcon={<ShieldAlert className="h-4 w-4" />}
            onClick={() => setTab('alerts')}
          >
            Cảnh báo & Lỗi (WARNING/ERROR)
          </Button>
        </div>

        <Button
          variant="secondary"
          size="sm"
          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          loading={loading}
          onClick={() => void loadPage(undefined, false)}
        >
          Làm mới
        </Button>
      </div>

      {/* Bộ lọc tìm kiếm */}
      <Card padded={false} className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
          <Input
            id="activity-search-input"
            label="Từ khóa (q)"
            placeholder="Nội dung, correlationId..."
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          <Select
            id="activity-room-select"
            label="Phòng học"
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
            options={[
              { value: 'ALL', label: 'Tất cả phòng' },
              ...classrooms.map((c) => ({ value: c.roomId, label: c.name })),
            ]}
          />
          <Select
            id="activity-category-select"
            label="Nhóm sự kiện"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            options={CATEGORIES}
          />
          {tab === 'activity' ? (
            <Select
              id="activity-severity-select"
              label="Mức độ"
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
              options={[
                { value: 'ALL', label: 'Tất cả mức độ' },
                { value: 'INFO', label: 'Thông tin (INFO)' },
                { value: 'WARNING', label: 'Cảnh báo (WARNING)' },
                { value: 'ERROR', label: 'Lỗi (ERROR)' },
              ]}
            />
          ) : (
            <div className="rounded-md border-2 border-[#141A17]/30 bg-[#FEF0C7] px-3 py-2 text-xs font-semibold text-[#78350F]">
              Chỉ hiển thị WARNING / ERROR
            </div>
          )}
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
            onClick={resetFilters}
          >
            Đặt lại bộ lọc
          </Button>
        </div>
      </Card>

      {/* Bảng kết quả + phân trang cursor */}
      {loading ? (
        <Card className="space-y-3">
          <SkeletonBlock className="h-6 w-48" />
          <SkeletonBlock className="h-12 w-full" />
          <SkeletonBlock className="h-12 w-full" />
        </Card>
      ) : errorInfo ? (
        <ErrorState
          title="Không thể tải dữ liệu nhật ký"
          message={errorInfo.message}
          code={errorInfo.code}
          correlationId={errorInfo.correlationId}
          onRetry={() => void loadPage(undefined, false)}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title="Không có sự kiện nào khớp bộ lọc"
          description={`Không tìm thấy bản ghi trong phạm vi ${scope} theo điều kiện lọc hiện tại.`}
          action={
            <Button variant="secondary" onClick={resetFilters}>
              Xóa bộ lọc
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          <DataTable
            caption="Bảng nhật ký hoạt động EcoClass"
            rows={items}
            getRowKey={(row) => row.eventId}
            columns={[
              {
                key: 'time',
                header: 'Thời gian (VN)',
                render: (row) => (
                  <span className="tabular-nums text-xs font-medium whitespace-nowrap">
                    {formatDateTimeVN(row.occurredAt)}
                  </span>
                ),
              },
              {
                key: 'severity',
                header: 'Mức độ & Nhóm',
                render: (row) => (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <SeverityBadge severity={row.severity} />
                    <StatusBadge tone="sage" label={row.category} />
                  </div>
                ),
              },
              {
                key: 'room',
                header: 'Phòng',
                render: (row) => (
                  <span className="text-xs font-semibold text-[#18382E]">
                    {row.roomId ? (roomNameMap.get(row.roomId) ?? row.roomId) : 'Toàn hệ thống'}
                  </span>
                ),
              },
              {
                key: 'message',
                header: 'Nội dung sự kiện',
                render: (row) => (
                  <div className="space-y-0.5">
                    <p className="text-sm text-[#141A17]">{row.message}</p>
                    <p className="font-mono text-[11px] text-[#18382E]/80">
                      {row.eventId} · correlationId: {row.correlationId}
                    </p>
                  </div>
                ),
              },
            ]}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#18382E]">
            <span>Đang hiển thị {items.length} sự kiện (phân trang theo cursor).</span>
            {nextCursor ? (
              <Button
                variant="secondary"
                size="sm"
                loading={loadingMore}
                onClick={() => void loadPage(nextCursor, true)}
              >
                Tải thêm trang tiếp theo
              </Button>
            ) : (
              <span className="font-semibold">Đã hết dữ liệu (nextCursor = null).</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
