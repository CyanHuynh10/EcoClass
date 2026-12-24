import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Ban,
  CalendarClock,
  CheckCircle2,
  Edit3,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import { APP_DEFAULTS } from '../config/env';
import { useAppContext } from '../context/appContext';
import { AdapterError } from '../services';
import type { Classroom, Device, RoomStatus, Schedule } from '../types/contract';
import { formatDateTimeVN, formatTimeVN, formatWarningCode } from '../utils/format';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  CommandStatusBadge,
  ConfirmDialog,
  ConnectionBadge,
  ControlModeBadge,
  DataTable,
  EmptyState,
  ErrorState,
  Input,
  PresenceBadge,
  ResourceStateBadge,
  SkeletonBlock,
  StatusBadge,
  useToast,
} from '../components/ui';

export function ClassroomDetailPage() {
  const { roomId: rawRoomId } = useParams<{ roomId: string }>();
  const roomId = rawRoomId ? decodeURIComponent(rawRoomId) : '';
  const { adapter, scope, handleAuthError } = useAppContext();
  const { pushToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [errorInfo, setErrorInfo] = useState<{
    message: string;
    code?: string;
    correlationId?: string;
  } | null>(null);
  const [classroom, setClassroom] = useState<Classroom | null>(null);
  const [roomStatus, setRoomStatus] = useState<RoomStatus | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);

  // Form thêm/sửa thiết bị
  const [deviceFormOpen, setDeviceFormOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState<Device | null>(null);
  const [deviceName, setDeviceName] = useState('');
  const [ratedPowerW, setRatedPowerW] = useState('1500');
  const [deviceFormError, setDeviceFormError] = useState<string | null>(null);
  const [savingDevice, setSavingDevice] = useState(false);

  // Xác nhận ngừng dùng thiết bị
  const [retireTarget, setRetireTarget] = useState<Device | null>(null);

  const isDemoScope = scope !== APP_DEFAULTS.DEFAULT_SCOPE;

  const fetchDetail = useCallback(async () => {
    if (!roomId) return;
    setLoading(true);
    setErrorInfo(null);
    try {
      const [roomRes, statusRes, devicesRes, schedulesRes] = await Promise.all([
        adapter.getClassroom(roomId, scope),
        adapter.getRoomStatus(roomId, scope),
        adapter.listDevices(roomId, { scope, limit: 100 }),
        adapter.listSchedules({ scope, roomId, limit: 100 }),
      ]);
      setClassroom(roomRes);
      setRoomStatus(statusRes);
      setDevices(devicesRes.items);
      setSchedules(schedulesRes.items);
    } catch (err) {
      if (handleAuthError(err)) return;
      if (err instanceof AdapterError) {
        setErrorInfo({ message: err.message, code: err.code, correlationId: err.correlationId });
      } else {
        setErrorInfo({ message: 'Không thể tải chi tiết phòng học.', code: 'UNKNOWN_ERROR' });
      }
    } finally {
      setLoading(false);
    }
  }, [adapter, roomId, scope, handleAuthError]);

  useEffect(() => {
    void fetchDetail();
  }, [fetchDetail]);

  const openCreateDevice = () => {
    setEditingDevice(null);
    setDeviceName('');
    setRatedPowerW('1200');
    setDeviceFormError(null);
    setDeviceFormOpen(true);
  };

  const openEditDevice = (device: Device) => {
    setEditingDevice(device);
    setDeviceName(device.name);
    setRatedPowerW(String(device.ratedPowerW));
    setDeviceFormError(null);
    setDeviceFormOpen(true);
  };

  const handleSaveDevice = async (event: FormEvent) => {
    event.preventDefault();
    setDeviceFormError(null);
    const powerNum = Number(ratedPowerW);
    if (!deviceName.trim()) {
      setDeviceFormError('Tên thiết bị không được để trống.');
      return;
    }
    if (!Number.isFinite(powerNum) || powerNum <= 0) {
      setDeviceFormError('Công suất định mức (W) phải lớn hơn 0.');
      return;
    }

    setSavingDevice(true);
    try {
      if (editingDevice) {
        const updated = await adapter.updateDevice(roomId, editingDevice.deviceId, {
          name: deviceName.trim(),
          ratedPowerW: Math.round(powerNum),
          active: editingDevice.active,
          expectedRevision: editingDevice.revision,
        });
        pushToast({
          variant: 'success',
          title: 'Đã cập nhật thiết bị',
          description: `${updated.name} · ${updated.ratedPowerW} W (rev ${updated.revision})`,
        });
      } else {
        const created = await adapter.createDevice(roomId, {
          name: deviceName.trim(),
          ratedPowerW: Math.round(powerNum),
          active: true,
        });
        pushToast({
          variant: 'success',
          title: 'Đã thêm thiết bị mới',
          description: `${created.name} · ${created.ratedPowerW} W`,
        });
      }
      setDeviceFormOpen(false);
      await fetchDetail();
    } catch (err) {
      if (handleAuthError(err)) return;
      setDeviceFormError(
        err instanceof AdapterError ? `[${err.code}] ${err.message}` : 'Không thể lưu thiết bị.',
      );
    } finally {
      setSavingDevice(false);
    }
  };

  const handleConfirmRetireDevice = async () => {
    if (!retireTarget) return;
    const target = retireTarget;
    setRetireTarget(null);
    try {
      await adapter.retireDevice(roomId, target.deviceId, target.revision);
      pushToast({
        variant: 'warning',
        title: 'Đã ngừng sử dụng thiết bị',
        description: `${target.name} đã được ngừng dùng (lịch sử tiêu thụ được bảo toàn).`,
      });
      await fetchDetail();
    } catch (err) {
      if (handleAuthError(err)) return;
      pushToast({
        variant: 'error',
        title: 'Không thể ngừng sử dụng thiết bị',
        description: err instanceof AdapterError ? `[${err.code}] ${err.message}` : 'Lỗi không xác định.',
      });
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-10 w-60" />
        <Card className="space-y-3">
          <SkeletonBlock className="h-6 w-72" />
          <SkeletonBlock className="h-24 w-full" />
        </Card>
      </div>
    );
  }

  if (errorInfo || !classroom) {
    return (
      <div className="space-y-4">
        <Link to="/classrooms">
          <Button variant="secondary" size="sm" leftIcon={<ArrowLeft className="h-4 w-4" />}>
            Quay về danh sách phòng
          </Button>
        </Link>
        <ErrorState
          title="Không thể tải chi tiết phòng học"
          message={errorInfo?.message ?? `Không tìm thấy phòng ${roomId}.`}
          code={errorInfo?.code}
          correlationId={errorInfo?.correlationId}
          onRetry={() => void fetchDetail()}
        />
      </div>
    );
  }

  const stateByDeviceId = new Map(
    (roomStatus?.deviceStates ?? []).map((ds) => [ds.deviceId, ds]),
  );
  const totalPowerW = devices
    .filter((d) => d.active)
    .reduce((sum, d) => sum + d.ratedPowerW, 0);

  return (
    <div className="space-y-5">
      {/* Thanh điều hướng quay lại + liên kết nhanh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/classrooms">
          <Button variant="secondary" size="sm" leftIcon={<ArrowLeft className="h-4 w-4" />}>
            Danh sách phòng học
          </Button>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/control?roomId=${encodeURIComponent(classroom.roomId)}`}>
            <Button variant="accent" size="sm" leftIcon={<SlidersHorizontal className="h-3.5 w-3.5" />}>
              Điều khiển phòng này
            </Button>
          </Link>
          <Link to={`/schedules?roomId=${encodeURIComponent(classroom.roomId)}`}>
            <Button variant="secondary" size="sm" leftIcon={<CalendarClock className="h-3.5 w-3.5" />}>
              Quản lý lịch phòng
            </Button>
          </Link>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => void fetchDetail()}
          >
            Làm mới
          </Button>
        </div>
      </div>

      {/* Thẻ thông tin chung và trạng thái vận hành */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2 space-y-3">
          <CardHeader
            title={classroom.name}
            subtitle={`Mã phòng: ${classroom.roomId} · Revision ${classroom.revision} · Phạm vi ${scope}`}
            action={
              classroom.active ? (
                <StatusBadge tone="mint" label="Hoạt động" icon={<CheckCircle2 className="h-3.5 w-3.5" />} />
              ) : (
                <StatusBadge tone="sage" label="Đã ngừng dùng" icon={<XCircle className="h-3.5 w-3.5" />} />
              )
            }
          />
          <p className="text-sm text-[#141A17]/90">
            {classroom.description || 'Chưa có mô tả chi tiết cho phòng học này.'}
          </p>
          <div className="flex flex-wrap items-center gap-4 border-t-2 border-[#141A17]/15 pt-3 text-xs text-[#18382E]">
            <span>
              Tổng thiết bị hoạt động:{' '}
              <strong>{devices.filter((d) => d.active).length}</strong> / {devices.length}
            </span>
            <span>
              Tổng công suất định mức: <strong className="tabular-nums">{totalPowerW} W</strong>
            </span>
            <span>
              Lịch học đang gán: <strong>{schedules.length}</strong>
            </span>
          </div>
        </Card>

        <Card tone="sage" className="space-y-3">
          <CardHeader title="Trạng thái cảm biến & Điều khiển" />
          {roomStatus ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                <ConnectionBadge state={roomStatus.connection} />
                <PresenceBadge status={roomStatus.presence} />
                <ControlModeBadge mode={roomStatus.controlMode} />
              </div>
              {roomStatus.warningCodes.length > 0 ? (
                <ul className="space-y-1 text-xs font-medium text-[#78350F]">
                  {roomStatus.warningCodes.map((code) => (
                    <li key={code}>• {formatWarningCode(code)}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs font-semibold text-[#18382E]">
                  Không có cảnh báo vận hành.
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-[#18382E]">Chưa ghi nhận dữ liệu RoomStatus.</p>
          )}
        </Card>
      </div>

      {/* Quản lý thiết bị trong phòng */}
      <Card className="space-y-4">
        <CardHeader
          title="Danh sách thiết bị & Công suất định mức"
          subtitle="Thay đổi công suất tạo revision mới và bảo toàn lịch sử năng lượng theo hợp đồng"
          action={
            !isDemoScope && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="h-4 w-4" />}
                onClick={openCreateDevice}
              >
                Thêm thiết bị
              </Button>
            )
          }
        />

        {deviceFormOpen && !isDemoScope && (
          <div className="rounded-lg border-2 border-[#141A17] bg-[#F3F5F4] p-4 space-y-3">
            <h3 className="font-heading text-sm font-bold text-[#141A17]">
              {editingDevice
                ? `Cập nhật thiết bị ${editingDevice.deviceId} (rev ${editingDevice.revision})`
                : 'Thêm thiết bị mới vào phòng'}
            </h3>
            {deviceFormError && (
              <Alert variant="error" title="Dữ liệu thiết bị chưa hợp lệ">
                {deviceFormError}
              </Alert>
            )}
            <form
              onSubmit={(e) => void handleSaveDevice(e)}
              className="grid grid-cols-1 gap-3 sm:grid-cols-3 items-end"
              noValidate
            >
              <Input
                id="device-name-input"
                label="Tên thiết bị *"
                placeholder="Ví dụ: Điều hòa Daikin 2HP"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                disabled={savingDevice}
              />
              <Input
                id="device-power-input"
                label="Công suất định mức (W) *"
                type="number"
                min={1}
                step={1}
                value={ratedPowerW}
                onChange={(e) => setRatedPowerW(e.target.value)}
                disabled={savingDevice}
              />
              <div className="flex items-center gap-2">
                <Button type="submit" variant="primary" size="sm" loading={savingDevice}>
                  {editingDevice ? 'Lưu thiết bị' : 'Lưu thiết bị mới'}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setDeviceFormOpen(false)}
                  disabled={savingDevice}
                >
                  Hủy
                </Button>
              </div>
            </form>
          </div>
        )}

        {devices.length === 0 ? (
          <EmptyState
            title="Phòng chưa có thiết bị nào"
            description="Thêm thiết bị kèm công suất định mức (W) để theo dõi trạng thái và ước tính điện năng."
          />
        ) : (
          <DataTable
            caption="Bảng thiết bị của phòng học"
            rows={devices}
            getRowKey={(d) => d.deviceId}
            columns={[
              {
                key: 'device',
                header: 'Thiết bị',
                render: (d) => (
                  <div>
                    <p className="font-heading text-sm font-bold text-[#141A17]">{d.name}</p>
                    <p className="font-mono text-[11px] text-[#18382E]/80">
                      {d.deviceId} · rev {d.revision}
                    </p>
                  </div>
                ),
              },
              {
                key: 'power',
                header: 'Công suất',
                align: 'right',
                render: (d) => <span className="font-mono font-bold tabular-nums">{d.ratedPowerW} W</span>,
              },
              {
                key: 'state',
                header: 'Desired → Reported · Lệnh',
                render: (d) => {
                  const ds = stateByDeviceId.get(d.deviceId);
                  if (!ds) return <span className="text-xs text-[#18382E]">Chưa có telemetry</span>;
                  return (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span>
                        Đích: <strong>{ds.desired}</strong> →
                      </span>
                      <ResourceStateBadge state={ds.reported} />
                      <CommandStatusBadge status={ds.commandStatus} />
                      <span className="text-[11px] text-[#18382E]/80">
                        ({formatTimeVN(ds.observedAt)})
                      </span>
                    </div>
                  );
                },
              },
              {
                key: 'active',
                header: 'Vòng đời',
                render: (d) =>
                  d.active ? (
                    <StatusBadge tone="mint" label="Đang dùng" icon={<CheckCircle2 className="h-3.5 w-3.5" />} />
                  ) : (
                    <StatusBadge tone="sage" label="Ngừng dùng" icon={<XCircle className="h-3.5 w-3.5" />} />
                  ),
              },
              {
                key: 'actions',
                header: 'Thao tác',
                align: 'right',
                render: (d) =>
                  !isDemoScope ? (
                    <div className="inline-flex items-center gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        leftIcon={<Edit3 className="h-3.5 w-3.5" />}
                        onClick={() => openEditDevice(d)}
                      >
                        Sửa
                      </Button>
                      {d.active && (
                        <Button
                          variant="danger"
                          size="sm"
                          leftIcon={<Ban className="h-3.5 w-3.5" />}
                          onClick={() => setRetireTarget(d)}
                        >
                          Ngừng
                        </Button>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs text-[#18382E]/70">Chỉ đọc</span>
                  ),
              },
            ]}
          />
        )}
      </Card>

      {/* Lịch học của phòng */}
      <Card className="space-y-3">
        <CardHeader
          title="Lịch học của phòng"
          subtitle={`Hiển thị theo múi giờ ${APP_DEFAULTS.DISPLAY_TIMEZONE}`}
          action={
            <Link to={`/schedules?roomId=${encodeURIComponent(classroom.roomId)}`}>
              <Button variant="secondary" size="sm">
                Mở trang Lịch học
              </Button>
            </Link>
          }
        />
        {schedules.length === 0 ? (
          <p className="text-sm text-[#18382E]">Phòng chưa có lịch học nào trong phạm vi {scope}.</p>
        ) : (
          <div className="space-y-2">
            {schedules.map((item) => (
              <div
                key={item.scheduleId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border-2 border-[#141A17] bg-[#F3F5F4] px-3.5 py-2.5 text-sm"
              >
                <div>
                  <p className="font-heading font-bold text-[#141A17]">{item.schedule.name}</p>
                  {item.schedule.kind === 'ONE_TIME' ? (
                    <p className="text-xs text-[#18382E]">
                      Một lần: {formatDateTimeVN(item.schedule.startsAt)} →{' '}
                      {formatDateTimeVN(item.schedule.endsAt)}
                    </p>
                  ) : (
                    <p className="text-xs text-[#18382E]">
                      Lặp tuần ({item.schedule.weekdays.join(', ')}): {item.schedule.startTime} →{' '}
                      {item.schedule.endTime}
                      {item.schedule.endDayOffset === 1 ? ' (+1 ngày)' : ''} · từ{' '}
                      {item.schedule.startDate}
                      {item.schedule.throughDate ? ` đến ${item.schedule.throughDate}` : ''}
                    </p>
                  )}
                </div>
                <StatusBadge
                  tone={item.schedule.enabled ? 'mint' : 'sage'}
                  label={item.schedule.enabled ? 'Đang bật' : 'Tạm tắt'}
                />
              </div>
            ))}
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(retireTarget)}
        tone="danger"
        title="Xác nhận ngừng sử dụng thiết bị?"
        description={
          retireTarget
            ? `Thiết bị "${retireTarget.name}" (${retireTarget.ratedPowerW} W) sẽ chuyển sang ngừng dùng (expectedRevision=${retireTarget.revision}). Lịch sử điện năng cũ được giữ nguyên.`
            : ''
        }
        confirmLabel="Ngừng sử dụng"
        cancelLabel="Hủy"
        onCancel={() => setRetireTarget(null)}
        onConfirm={() => void handleConfirmRetireDevice()}
      />
    </div>
  );
}
