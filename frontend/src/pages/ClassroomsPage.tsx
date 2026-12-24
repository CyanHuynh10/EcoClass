import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Ban,
  Edit3,
  Plus,
  RefreshCw,
  Search,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { APP_DEFAULTS } from '../config/env';
import { useAppContext } from '../context/appContext';
import { AdapterError } from '../services';
import type { Classroom, RoomStatus } from '../types/contract';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  ConnectionBadge,
  ControlModeBadge,
  DataTable,
  EmptyState,
  ErrorState,
  Input,
  PresenceBadge,
  Select,
  SkeletonBlock,
  StatusBadge,
  useToast,
} from '../components/ui';

type StatusFilter = 'ALL' | 'ACTIVE' | 'RETIRED';

export function ClassroomsPage() {
  const { adapter, scope, handleAuthError } = useAppContext();
  const { pushToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [errorInfo, setErrorInfo] = useState<{
    message: string;
    code?: string;
    correlationId?: string;
  } | null>(null);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [statuses, setStatuses] = useState<Map<string, RoomStatus>>(new Map());
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');

  // Form tạo/chỉnh sửa phòng
  const [formOpen, setFormOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<Classroom | null>(null);
  const [roomName, setRoomName] = useState('');
  const [roomDescription, setRoomDescription] = useState('');
  const [roomActive, setRoomActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Xác nhận ngừng sử dụng phòng
  const [retireTarget, setRetireTarget] = useState<Classroom | null>(null);

  const isDemoScope = scope !== APP_DEFAULTS.DEFAULT_SCOPE;

  const fetchClassrooms = useCallback(async () => {
    setLoading(true);
    setErrorInfo(null);
    try {
      const [page, dashboard] = await Promise.all([
        adapter.listClassrooms({ scope, limit: 100 }),
        adapter.getDashboard({ scope }),
      ]);
      setClassrooms(page.items);
      setStatuses(new Map(dashboard.rooms.map((r) => [r.roomId, r])));
    } catch (err) {
      if (handleAuthError(err)) return;
      if (err instanceof AdapterError) {
        setErrorInfo({ message: err.message, code: err.code, correlationId: err.correlationId });
      } else {
        setErrorInfo({ message: 'Không thể tải danh sách phòng học.', code: 'UNKNOWN_ERROR' });
      }
    } finally {
      setLoading(false);
    }
  }, [adapter, scope, handleAuthError]);

  useEffect(() => {
    void fetchClassrooms();
  }, [fetchClassrooms]);

  const filteredRooms = useMemo(() => {
    const q = search.trim().toLowerCase();
    return classrooms.filter((room) => {
      if (statusFilter === 'ACTIVE' && !room.active) return false;
      if (statusFilter === 'RETIRED' && room.active) return false;
      if (!q) return true;
      return (
        room.name.toLowerCase().includes(q) ||
        room.roomId.toLowerCase().includes(q) ||
        room.description.toLowerCase().includes(q)
      );
    });
  }, [classrooms, search, statusFilter]);

  const openCreateForm = () => {
    setEditingRoom(null);
    setRoomName('');
    setRoomDescription('');
    setRoomActive(true);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (room: Classroom) => {
    setEditingRoom(room);
    setRoomName(room.name);
    setRoomDescription(room.description);
    setRoomActive(room.active);
    setFormError(null);
    setFormOpen(true);
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (!roomName.trim()) {
      setFormError('Tên phòng học không được để trống.');
      return;
    }

    setSaving(true);
    try {
      if (editingRoom) {
        const updated = await adapter.updateClassroom(editingRoom.roomId, {
          name: roomName.trim(),
          description: roomDescription.trim(),
          active: roomActive,
          expectedRevision: editingRoom.revision,
        });
        pushToast({
          variant: 'success',
          title: 'Đã cập nhật phòng học',
          description: `${updated.name} (revision ${updated.revision})`,
        });
      } else {
        const created = await adapter.createClassroom({
          name: roomName.trim(),
          description: roomDescription.trim(),
          active: roomActive,
        });
        pushToast({
          variant: 'success',
          title: 'Đã tạo phòng học mới',
          description: `${created.name} (${created.roomId})`,
        });
      }
      setFormOpen(false);
      await fetchClassrooms();
    } catch (err) {
      if (handleAuthError(err)) return;
      if (err instanceof AdapterError) {
        setFormError(`[${err.code}] ${err.message}`);
      } else {
        setFormError('Không thể lưu thông tin phòng học.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmRetire = async () => {
    if (!retireTarget) return;
    const target = retireTarget;
    setRetireTarget(null);
    try {
      await adapter.retireClassroom(target.roomId, target.revision);
      pushToast({
        variant: 'warning',
        title: 'Đã ngừng sử dụng phòng học',
        description: `${target.name} đã chuyển sang ngừng hoạt động (lịch sử được bảo toàn).`,
      });
      await fetchClassrooms();
    } catch (err) {
      if (handleAuthError(err)) return;
      pushToast({
        variant: 'error',
        title: 'Không thể ngừng sử dụng phòng',
        description: err instanceof AdapterError ? `[${err.code}] ${err.message}` : 'Lỗi không xác định.',
      });
    }
  };

  return (
    <div className="space-y-5">
      {isDemoScope && (
        <Alert variant="warning" title={`Đang xem snapshot của phạm vi ${scope}`}>
          Theo OpenAPI Contract, thao tác tạo/sửa/ngừng sử dụng phòng chỉ áp dụng trên phạm vi vận
          hành <strong>OPERATING</strong>. Danh sách dưới đây là bản sao chỉ đọc của phiên mô phỏng.
        </Alert>
      )}

      {/* Thanh tìm kiếm, lọc và hành động */}
      <Card padded={false} className="p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3 flex-1 min-w-[260px]">
            <div className="flex-1 min-w-[220px] max-w-md">
              <Input
                id="classrooms-search"
                label="Tìm kiếm phòng học"
                placeholder="Nhập tên phòng, mã phòng hoặc mô tả..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <Select
              id="classrooms-status-filter"
              label="Trạng thái phòng"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              options={[
                { value: 'ALL', label: `Tất cả (${classrooms.length})` },
                {
                  value: 'ACTIVE',
                  label: `Đang hoạt động (${classrooms.filter((r) => r.active).length})`,
                },
                {
                  value: 'RETIRED',
                  label: `Đã ngừng dùng (${classrooms.filter((r) => !r.active).length})`,
                },
              ]}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              loading={loading}
              onClick={() => void fetchClassrooms()}
            >
              Làm mới
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="h-4 w-4" />}
              disabled={isDemoScope}
              onClick={openCreateForm}
            >
              Thêm phòng học
            </Button>
          </div>
        </div>
      </Card>

      {/* Biểu mẫu tạo/sửa phòng */}
      {formOpen && !isDemoScope && (
        <Card tone="sage" className="space-y-4">
          <CardHeader
            title={editingRoom ? `Chỉnh sửa phòng ${editingRoom.roomId}` : 'Tạo phòng học mới'}
            subtitle={
              editingRoom
                ? `Gửi kèm expectedRevision = ${editingRoom.revision} để chống ghi đè đồng thời.`
                : 'Phòng mới được tạo trên phạm vi OPERATING theo schema RoomWrite.'
            }
          />
          {formError && (
            <Alert variant="error" title="Lỗi kiểm tra dữ liệu">
              {formError}
            </Alert>
          )}
          <form onSubmit={(e) => void handleSave(e)} className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Input
              id="classroom-form-name"
              label="Tên phòng học *"
              placeholder="Ví dụ: P405 — Phòng hội thảo IoT"
              value={roomName}
              onChange={(e) => setRoomName(e.target.value)}
              disabled={saving}
            />
            <Input
              id="classroom-form-desc"
              label="Mô tả phòng"
              placeholder="Sức chứa, khu vực, hệ thống thiết bị..."
              value={roomDescription}
              onChange={(e) => setRoomDescription(e.target.value)}
              disabled={saving}
            />
            <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-sm font-medium text-[#141A17] cursor-pointer">
                <input
                  type="checkbox"
                  checked={roomActive}
                  onChange={(e) => setRoomActive(e.target.checked)}
                  className="h-4 w-4 accent-[#18382E]"
                />
                Phòng đang hoạt động (active)
              </label>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setFormOpen(false)}
                  disabled={saving}
                >
                  Hủy
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={saving}>
                  {editingRoom ? 'Lưu cập nhật' : 'Tạo phòng'}
                </Button>
              </div>
            </div>
          </form>
        </Card>
      )}

      {/* Nội dung bảng phòng học */}
      {loading ? (
        <Card className="space-y-3">
          <SkeletonBlock className="h-6 w-48" />
          <SkeletonBlock className="h-12 w-full" />
          <SkeletonBlock className="h-12 w-full" />
          <SkeletonBlock className="h-12 w-full" />
        </Card>
      ) : errorInfo ? (
        <ErrorState
          title="Không thể tải danh sách phòng học"
          message={errorInfo.message}
          code={errorInfo.code}
          correlationId={errorInfo.correlationId}
          onRetry={() => void fetchClassrooms()}
        />
      ) : filteredRooms.length === 0 ? (
        <EmptyState
          title="Không tìm thấy phòng học phù hợp"
          description={
            search || statusFilter !== 'ALL'
              ? 'Thử xóa từ khóa tìm kiếm hoặc đổi bộ lọc trạng thái.'
              : 'Chưa có phòng học nào trong phạm vi hiện tại.'
          }
          action={
            search || statusFilter !== 'ALL' ? (
              <Button
                variant="secondary"
                leftIcon={<Search className="h-4 w-4" />}
                onClick={() => {
                  setSearch('');
                  setStatusFilter('ALL');
                }}
              >
                Xóa bộ lọc
              </Button>
            ) : !isDemoScope ? (
              <Button variant="primary" leftIcon={<Plus className="h-4 w-4" />} onClick={openCreateForm}>
                Thêm phòng học đầu tiên
              </Button>
            ) : undefined
          }
        />
      ) : (
        <DataTable
          caption="Danh sách phòng học EcoClass"
          rows={filteredRooms}
          getRowKey={(row) => row.roomId}
          columns={[
            {
              key: 'name',
              header: 'Phòng học',
              render: (row) => (
                <div>
                  <Link
                    to={`/classrooms/${encodeURIComponent(row.roomId)}`}
                    className="inline-flex items-center gap-1 font-heading text-sm font-bold text-[#18382E] hover:underline"
                  >
                    <span>{row.name}</span>
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </Link>
                  <p className="mt-0.5 text-xs text-[#141A17]/80">{row.description || 'Chưa có mô tả'}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-[#18382E]/80">
                    ID: {row.roomId} · rev {row.revision}
                  </p>
                </div>
              ),
            },
            {
              key: 'active',
              header: 'Trạng thái',
              render: (row) =>
                row.active ? (
                  <StatusBadge
                    tone="mint"
                    label="Hoạt động"
                    icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                  />
                ) : (
                  <StatusBadge
                    tone="sage"
                    label="Đã ngừng dùng"
                    icon={<XCircle className="h-3.5 w-3.5" />}
                  />
                ),
            },
            {
              key: 'runtime',
              header: 'Kết nối & Chế độ',
              render: (row) => {
                const st = statuses.get(row.roomId);
                if (!st) {
                  return <span className="text-xs text-[#18382E]/75">Không có trạng thái chạy</span>;
                }
                return (
                  <div className="flex flex-wrap gap-1.5">
                    <ConnectionBadge state={st.connection} />
                    <PresenceBadge status={st.presence} />
                    <ControlModeBadge mode={st.controlMode} />
                  </div>
                );
              },
            },
            {
              key: 'actions',
              header: 'Thao tác',
              align: 'right',
              render: (row) => (
                <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                  <Link to={`/classrooms/${encodeURIComponent(row.roomId)}`}>
                    <Button variant="secondary" size="sm">
                      Chi tiết
                    </Button>
                  </Link>
                  {!isDemoScope && (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        leftIcon={<Edit3 className="h-3.5 w-3.5" />}
                        onClick={() => openEditForm(row)}
                      >
                        Sửa
                      </Button>
                      {row.active && (
                        <Button
                          variant="danger"
                          size="sm"
                          leftIcon={<Ban className="h-3.5 w-3.5" />}
                          onClick={() => setRetireTarget(row)}
                        >
                          Ngừng dùng
                        </Button>
                      )}
                    </>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}

      <ConfirmDialog
        open={Boolean(retireTarget)}
        tone="danger"
        title="Xác nhận ngừng sử dụng phòng học?"
        description={
          retireTarget
            ? `Phòng "${retireTarget.name}" (${retireTarget.roomId}) sẽ chuyển sang trạng thái ngừng hoạt động (expectedRevision=${retireTarget.revision}). Dữ liệu lịch sử năng lượng và nhật ký vẫn được bảo toàn.`
            : ''
        }
        confirmLabel="Ngừng sử dụng"
        cancelLabel="Giữ nguyên"
        onCancel={() => setRetireTarget(null)}
        onConfirm={() => void handleConfirmRetire()}
      />
    </div>
  );
}
