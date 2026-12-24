import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Edit3,
  Moon,
  Plus,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import { APP_DEFAULTS } from '../config/env';
import { useAppContext } from '../context/appContext';
import { AdapterError } from '../services';
import type {
  Classroom,
  Schedule,
  ScheduleWrite,
  Weekday,
} from '../types/contract';
import { formatDateTimeVN } from '../utils/format';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
  StatusBadge,
  useToast,
} from '../components/ui';

const WEEKDAYS: ReadonlyArray<{ id: Weekday; label: string }> = [
  { id: 'MON', label: 'T2' },
  { id: 'TUE', label: 'T3' },
  { id: 'WED', label: 'T4' },
  { id: 'THU', label: 'T5' },
  { id: 'FRI', label: 'T6' },
  { id: 'SAT', label: 'T7' },
  { id: 'SUN', label: 'CN' },
];

/** Chuyển ngày YYYY-MM-DD và giờ HH:mm theo Asia/Ho_Chi_Minh (+07:00) sang ISO 8601 UTC */
function vnLocalToUtcIso(dateStr: string, timeStr: string): string {
  return new Date(`${dateStr}T${timeStr}:00+07:00`).toISOString();
}

/** Tách ISO 8601 UTC sang { date: YYYY-MM-DD, time: HH:mm } tại Asia/Ho_Chi_Minh */
function utcIsoToVnLocal(iso: string): { date: string; time: string } {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    return { date: '2026-12-24', time: '08:00' };
  }
  const vn = new Date(ms + 7 * 60 * 60 * 1000);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vn.getUTCDate()).padStart(2, '0');
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const mm = String(vn.getUTCMinutes()).padStart(2, '0');
  return { date: `${y}-${m}-${d}`, time: `${hh}:${mm}` };
}

export function SchedulesPage() {
  const { adapter, scope, handleAuthError } = useAppContext();
  const { pushToast } = useToast();
  const [searchParams] = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [errorInfo, setErrorInfo] = useState<{
    message: string;
    code?: string;
    correlationId?: string;
  } | null>(null);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);

  // Bộ lọc
  const [roomFilter, setRoomFilter] = useState<string>(searchParams.get('roomId') ?? 'ALL');
  const [kindFilter, setKindFilter] = useState<'ALL' | 'ONE_TIME' | 'WEEKLY'>('ALL');

  // Biểu mẫu tạo / sửa lịch
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Schedule | null>(null);
  const [formRoomId, setFormRoomId] = useState('');
  const [formKind, setFormKind] = useState<'WEEKLY' | 'ONE_TIME'>('WEEKLY');
  const [formName, setFormName] = useState('');
  const [formEnabled, setFormEnabled] = useState(true);

  // Trường ONE_TIME (nhập theo giờ VN rồi đổi sang UTC)
  const [oneTimeStartDate, setOneTimeStartDate] = useState('2026-12-25');
  const [oneTimeStartTime, setOneTimeStartTime] = useState('08:00');
  const [oneTimeEndDate, setOneTimeEndDate] = useState('2026-12-25');
  const [oneTimeEndTime, setOneTimeEndTime] = useState('10:30');

  // Trường WEEKLY
  const [weeklyStartDate, setWeeklyStartDate] = useState('2026-12-24');
  const [weeklyThroughDate, setWeeklyThroughDate] = useState('2027-01-31');
  const [weeklyDays, setWeeklyDays] = useState<Weekday[]>(['MON', 'WED']);
  const [weeklyStartTime, setWeeklyStartTime] = useState('13:30');
  const [weeklyEndTime, setWeeklyEndTime] = useState('16:00');
  const [weeklyOvernight, setWeeklyOvernight] = useState(false);

  const [formError, setFormError] = useState<{
    message: string;
    code?: string;
    correlationId?: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  const [cancelTarget, setCancelTarget] = useState<Schedule | null>(null);

  const isDemoScope = scope !== APP_DEFAULTS.DEFAULT_SCOPE;

  const fetchData = useCallback(async () => {
    setLoading(true);
    setErrorInfo(null);
    try {
      const [roomRes, schedRes] = await Promise.all([
        adapter.listClassrooms({ scope, limit: 100 }),
        adapter.listSchedules({
          scope,
          roomId: roomFilter !== 'ALL' ? roomFilter : undefined,
          limit: 100,
        }),
      ]);
      setClassrooms(roomRes.items);
      setSchedules(schedRes.items);
    } catch (err) {
      if (handleAuthError(err)) return;
      if (err instanceof AdapterError) {
        setErrorInfo({ message: err.message, code: err.code, correlationId: err.correlationId });
      } else {
        setErrorInfo({ message: 'Không thể tải danh sách lịch học.', code: 'UNKNOWN_ERROR' });
      }
    } finally {
      setLoading(false);
    }
  }, [adapter, scope, roomFilter, handleAuthError]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const roomNameMap = useMemo(
    () => new Map(classrooms.map((c) => [c.roomId, c.name])),
    [classrooms],
  );

  const visibleSchedules = useMemo(
    () =>
      schedules.filter((s) => {
        if (kindFilter !== 'ALL' && s.schedule.kind !== kindFilter) return false;
        return true;
      }),
    [schedules, kindFilter],
  );

  const openCreateForm = () => {
    setEditing(null);
    setFormRoomId(
      roomFilter !== 'ALL' ? roomFilter : (classrooms.find((c) => c.active)?.roomId ?? ''),
    );
    setFormKind('WEEKLY');
    setFormName('');
    setFormEnabled(true);
    setWeeklyStartDate('2026-12-24');
    setWeeklyThroughDate('2027-01-31');
    setWeeklyDays(['TUE', 'THU']);
    setWeeklyStartTime('08:00');
    setWeeklyEndTime('10:30');
    setWeeklyOvernight(false);
    setOneTimeStartDate('2026-12-25');
    setOneTimeStartTime('08:00');
    setOneTimeEndDate('2026-12-25');
    setOneTimeEndTime('10:30');
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (item: Schedule) => {
    setEditing(item);
    setFormRoomId(item.roomId);
    setFormName(item.schedule.name);
    setFormEnabled(item.schedule.enabled);
    setFormKind(item.schedule.kind);

    if (item.schedule.kind === 'ONE_TIME') {
      const startLocal = utcIsoToVnLocal(item.schedule.startsAt);
      const endLocal = utcIsoToVnLocal(item.schedule.endsAt);
      setOneTimeStartDate(startLocal.date);
      setOneTimeStartTime(startLocal.time);
      setOneTimeEndDate(endLocal.date);
      setOneTimeEndTime(endLocal.time);
    } else {
      setWeeklyStartDate(item.schedule.startDate);
      setWeeklyThroughDate(item.schedule.throughDate ?? '');
      setWeeklyDays([...item.schedule.weekdays]);
      setWeeklyStartTime(item.schedule.startTime);
      setWeeklyEndTime(item.schedule.endTime);
      setWeeklyOvernight(item.schedule.endDayOffset === 1);
    }
    setFormError(null);
    setFormOpen(true);
  };

  const toggleWeekday = (day: Weekday) => {
    setWeeklyDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day],
    );
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (!formRoomId) {
      setFormError({ message: 'Vui lòng chọn phòng học.', code: 'VALIDATION_ERROR' });
      return;
    }
    if (!formName.trim()) {
      setFormError({ message: 'Tên lịch học không được để trống.', code: 'VALIDATION_ERROR' });
      return;
    }

    let payload: ScheduleWrite;
    if (formKind === 'ONE_TIME') {
      const startsAt = vnLocalToUtcIso(oneTimeStartDate, oneTimeStartTime);
      const endsAt = vnLocalToUtcIso(oneTimeEndDate, oneTimeEndTime);
      if (Date.parse(startsAt) >= Date.parse(endsAt)) {
        setFormError({
          message: 'Thời điểm kết thúc phải sau thời điểm bắt đầu.',
          code: 'VALIDATION_ERROR',
        });
        return;
      }
      payload = {
        kind: 'ONE_TIME',
        name: formName.trim(),
        enabled: formEnabled,
        startsAt,
        endsAt,
      };
    } else {
      if (weeklyDays.length === 0) {
        setFormError({
          message: 'Vui lòng chọn ít nhất một thứ trong tuần.',
          code: 'VALIDATION_ERROR',
        });
        return;
      }
      payload = {
        kind: 'WEEKLY',
        name: formName.trim(),
        enabled: formEnabled,
        startDate: weeklyStartDate,
        throughDate: weeklyThroughDate.trim() ? weeklyThroughDate.trim() : null,
        weekdays: weeklyDays,
        startTime: weeklyStartTime,
        endTime: weeklyEndTime,
        endDayOffset: weeklyOvernight ? 1 : 0,
        timeZone: 'Asia/Ho_Chi_Minh',
      };
    }

    setSaving(true);
    try {
      if (editing) {
        const updated = await adapter.updateSchedule(editing.roomId, editing.scheduleId, {
          schedule: payload,
          expectedRevision: editing.revision,
        });
        pushToast({
          variant: 'success',
          title: 'Đã cập nhật lịch học',
          description: `${updated.schedule.name} (rev ${updated.revision})`,
        });
      } else {
        const created = await adapter.createSchedule(formRoomId, payload);
        pushToast({
          variant: 'success',
          title: 'Đã tạo lịch học mới',
          description: `${created.schedule.name} (${created.scheduleId})`,
        });
      }
      setFormOpen(false);
      await fetchData();
    } catch (err) {
      if (handleAuthError(err)) return;
      if (err instanceof AdapterError) {
        setFormError({
          message: err.message,
          code: err.code,
          correlationId: err.correlationId,
        });
      } else {
        setFormError({ message: 'Không thể lưu lịch học.', code: 'UNKNOWN_ERROR' });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    const target = cancelTarget;
    setCancelTarget(null);
    try {
      await adapter.cancelSchedule(target.roomId, target.scheduleId, target.revision);
      pushToast({
        variant: 'warning',
        title: 'Đã hủy lịch học',
        description: `Lịch "${target.schedule.name}" đã bị hủy (revision cũ được lưu lịch sử).`,
      });
      await fetchData();
    } catch (err) {
      if (handleAuthError(err)) return;
      pushToast({
        variant: 'error',
        title: 'Không thể hủy lịch học',
        description: err instanceof AdapterError ? `[${err.code}] ${err.message}` : 'Lỗi không xác định.',
      });
    }
  };

  return (
    <div className="space-y-5">
      {isDemoScope && (
        <Alert variant="warning" title={`Lịch học chỉ đọc trong phạm vi ${scope}`}>
          Theo hợp đồng, lịch học trong phạm vi mô phỏng đến từ snapshot khi khởi chạy phiên. Chuyển
          về <strong>OPERATING</strong> để thêm/sửa/hủy lịch vận hành.
        </Alert>
      )}

      {/* Thanh bộ lọc và nút tạo lịch */}
      <Card padded={false} className="p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <Select
              id="schedules-room-filter"
              label="Lọc theo phòng học"
              value={roomFilter}
              onChange={(e) => setRoomFilter(e.target.value)}
              options={[
                { value: 'ALL', label: 'Tất cả phòng học' },
                ...classrooms.map((c) => ({ value: c.roomId, label: c.name })),
              ]}
              className="min-w-[230px]"
            />
            <Select
              id="schedules-kind-filter"
              label="Loại lịch"
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as 'ALL' | 'ONE_TIME' | 'WEEKLY')}
              options={[
                { value: 'ALL', label: 'Tất cả loại' },
                { value: 'WEEKLY', label: 'Lặp hằng tuần (WEEKLY)' },
                { value: 'ONE_TIME', label: 'Một lần (ONE_TIME)' },
              ]}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md border-[1.5px] border-[#141A17]/40 bg-[#F3F5F4] px-2.5 py-1.5 text-xs font-medium text-[#18382E]">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              Múi giờ hiển thị: {APP_DEFAULTS.DISPLAY_TIMEZONE}
            </span>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              loading={loading}
              onClick={() => void fetchData()}
            >
              Làm mới
            </Button>
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="h-4 w-4" />}
              disabled={isDemoScope || classrooms.length === 0}
              onClick={openCreateForm}
            >
              Thêm lịch học
            </Button>
          </div>
        </div>
      </Card>

      {/* Biểu mẫu tạo/chỉnh sửa lịch */}
      {formOpen && !isDemoScope && (
        <Card tone="sage" className="space-y-4">
          <CardHeader
            title={editing ? `Chỉnh sửa lịch ${editing.scheduleId}` : 'Tạo lịch học mới'}
            subtitle="Hệ thống kiểm tra chống trùng lịch (409 SCHEDULE_OVERLAP) trong cùng phòng, kể cả lịch lặp tuần và lịch qua ngày (endDayOffset = 1)."
          />

          {formError && (
            <Alert
              variant="error"
              title={`Không thể lưu lịch (${formError.code ?? 'ERROR'})`}
              correlationId={formError.correlationId}
            >
              {formError.message}
            </Alert>
          )}

          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <Select
                id="schedule-room-select"
                label="Phòng học *"
                value={formRoomId}
                onChange={(e) => setFormRoomId(e.target.value)}
                disabled={Boolean(editing) || saving}
                options={classrooms.map((c) => ({ value: c.roomId, label: c.name }))}
              />
              <Select
                id="schedule-kind-select"
                label="Loại lịch *"
                value={formKind}
                onChange={(e) => setFormKind(e.target.value as 'WEEKLY' | 'ONE_TIME')}
                disabled={saving}
                options={[
                  { value: 'WEEKLY', label: 'Lặp hằng tuần (WEEKLY)' },
                  { value: 'ONE_TIME', label: 'Một lần (ONE_TIME)' },
                ]}
              />
              <Input
                id="schedule-name-input"
                label="Tên lịch học *"
                placeholder="Ví dụ: Lập trình Cloud — Ca chiều"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                disabled={saving}
              />
            </div>

            {formKind === 'ONE_TIME' ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Input
                  id="onetime-start-date"
                  label="Ngày bắt đầu (VN)"
                  type="date"
                  value={oneTimeStartDate}
                  onChange={(e) => setOneTimeStartDate(e.target.value)}
                />
                <Input
                  id="onetime-start-time"
                  label="Giờ bắt đầu (VN)"
                  type="time"
                  value={oneTimeStartTime}
                  onChange={(e) => setOneTimeStartTime(e.target.value)}
                />
                <Input
                  id="onetime-end-date"
                  label="Ngày kết thúc (VN)"
                  type="date"
                  value={oneTimeEndDate}
                  onChange={(e) => setOneTimeEndDate(e.target.value)}
                />
                <Input
                  id="onetime-end-time"
                  label="Giờ kết thúc (VN)"
                  type="time"
                  value={oneTimeEndTime}
                  onChange={(e) => setOneTimeEndTime(e.target.value)}
                />
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Input
                    id="weekly-start-date"
                    label="Hiệu lực từ ngày (VN)"
                    type="date"
                    value={weeklyStartDate}
                    onChange={(e) => setWeeklyStartDate(e.target.value)}
                  />
                  <Input
                    id="weekly-through-date"
                    label="Đến ngày (tùy chọn)"
                    type="date"
                    value={weeklyThroughDate}
                    onChange={(e) => setWeeklyThroughDate(e.target.value)}
                  />
                  <Input
                    id="weekly-start-time"
                    label="Giờ bắt đầu (HH:mm)"
                    type="time"
                    value={weeklyStartTime}
                    onChange={(e) => setWeeklyStartTime(e.target.value)}
                  />
                  <Input
                    id="weekly-end-time"
                    label="Giờ kết thúc (HH:mm)"
                    type="time"
                    value={weeklyEndTime}
                    onChange={(e) => setWeeklyEndTime(e.target.value)}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4">
                  <fieldset className="space-y-1.5">
                    <legend className="font-heading text-xs font-bold uppercase tracking-wide text-[#18382E]">
                      Các thứ lặp lại *
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {WEEKDAYS.map((day) => {
                        const checked = weeklyDays.includes(day.id);
                        return (
                          <label
                            key={day.id}
                            className={`inline-flex items-center gap-1.5 rounded-md border-2 border-[#141A17] px-2.5 py-1 text-xs font-heading font-bold cursor-pointer ${
                              checked
                                ? 'bg-[#18382E] text-[#FFFFFF] shadow-[2px_2px_0px_#141A17]'
                                : 'bg-[#FFFFFF] text-[#141A17]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleWeekday(day.id)}
                              className="sr-only"
                            />
                            {day.label}
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>

                  <label className="inline-flex items-center gap-2 rounded-md border-2 border-[#141A17] bg-[#FFFFFF] px-3 py-2 text-xs font-semibold text-[#141A17] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={weeklyOvernight}
                      onChange={(e) => setWeeklyOvernight(e.target.checked)}
                      className="h-4 w-4 accent-[#18382E]"
                    />
                    <Moon className="h-3.5 w-3.5 text-[#18382E]" aria-hidden="true" />
                    Lịch qua ngày (endDayOffset = 1)
                  </label>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-[#141A17]/15 pt-3">
              <label className="inline-flex items-center gap-2 text-sm font-medium text-[#141A17] cursor-pointer">
                <input
                  type="checkbox"
                  checked={formEnabled}
                  onChange={(e) => setFormEnabled(e.target.checked)}
                  className="h-4 w-4 accent-[#18382E]"
                />
                Kích hoạt lịch học (enabled)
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
                  {editing ? 'Lưu thay đổi' : 'Tạo lịch học'}
                </Button>
              </div>
            </div>
          </form>
        </Card>
      )}

      {/* Bảng lịch học */}
      {loading ? (
        <Card className="space-y-3">
          <SkeletonBlock className="h-6 w-48" />
          <SkeletonBlock className="h-12 w-full" />
          <SkeletonBlock className="h-12 w-full" />
        </Card>
      ) : errorInfo ? (
        <ErrorState
          title="Không thể tải danh sách lịch học"
          message={errorInfo.message}
          code={errorInfo.code}
          correlationId={errorInfo.correlationId}
          onRetry={() => void fetchData()}
        />
      ) : visibleSchedules.length === 0 ? (
        <EmptyState
          title="Chưa có lịch học nào phù hợp"
          description="Thử thay đổi bộ lọc phòng/loại lịch hoặc thêm lịch học mới cho phạm vi OPERATING."
          action={
            !isDemoScope ? (
              <Button variant="primary" leftIcon={<Plus className="h-4 w-4" />} onClick={openCreateForm}>
                Thêm lịch học
              </Button>
            ) : undefined
          }
        />
      ) : (
        <DataTable
          caption="Danh sách lịch học EcoClass"
          rows={visibleSchedules}
          getRowKey={(row) => row.scheduleId}
          columns={[
            {
              key: 'name',
              header: 'Tên lịch & Phòng',
              render: (row) => (
                <div>
                  <p className="font-heading text-sm font-bold text-[#141A17]">{row.schedule.name}</p>
                  <p className="text-xs text-[#18382E]">
                    {roomNameMap.get(row.roomId) ?? row.roomId} ·{' '}
                    <span className="font-mono">{row.scheduleId}</span> · rev {row.revision}
                  </p>
                </div>
              ),
            },
            {
              key: 'kind',
              header: 'Loại & Thời gian (Asia/Ho_Chi_Minh)',
              render: (row) =>
                row.schedule.kind === 'ONE_TIME' ? (
                  <div className="space-y-1 text-xs">
                    <StatusBadge
                      tone="info"
                      label="Một lần (ONE_TIME)"
                      icon={<CalendarClock className="h-3.5 w-3.5" />}
                    />
                    <p className="tabular-nums font-medium text-[#141A17]">
                      {formatDateTimeVN(row.schedule.startsAt)} →{' '}
                      {formatDateTimeVN(row.schedule.endsAt)}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge
                        tone="forest"
                        label="Lặp tuần (WEEKLY)"
                        icon={<CalendarClock className="h-3.5 w-3.5" />}
                      />
                      {row.schedule.endDayOffset === 1 && (
                        <StatusBadge
                          tone="warning"
                          label="Qua ngày (+1)"
                          icon={<Moon className="h-3.5 w-3.5" />}
                        />
                      )}
                    </div>
                    <p className="tabular-nums font-medium text-[#141A17]">
                      {row.schedule.weekdays.join(', ')} · {row.schedule.startTime} →{' '}
                      {row.schedule.endTime}
                      {row.schedule.endDayOffset === 1 ? ' (ngày hôm sau)' : ''}
                    </p>
                    <p className="text-[11px] text-[#18382E]/85">
                      Hiệu lực: {row.schedule.startDate}
                      {row.schedule.throughDate ? ` → ${row.schedule.throughDate}` : ' (không giới hạn)'}{' '}
                      · {row.schedule.timeZone}
                    </p>
                  </div>
                ),
            },
            {
              key: 'status',
              header: 'Trạng thái',
              render: (row) =>
                row.schedule.enabled ? (
                  <StatusBadge tone="mint" label="Đang bật" icon={<CheckCircle2 className="h-3.5 w-3.5" />} />
                ) : (
                  <StatusBadge tone="sage" label="Tạm tắt" icon={<XCircle className="h-3.5 w-3.5" />} />
                ),
            },
            {
              key: 'actions',
              header: 'Thao tác',
              align: 'right',
              render: (row) =>
                !isDemoScope ? (
                  <div className="inline-flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      leftIcon={<Edit3 className="h-3.5 w-3.5" />}
                      onClick={() => openEditForm(row)}
                    >
                      Sửa
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() => setCancelTarget(row)}
                    >
                      Hủy lịch
                    </Button>
                  </div>
                ) : (
                  <span className="text-xs text-[#18382E]/70">Snapshot chỉ đọc</span>
                ),
            },
          ]}
        />
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        tone="danger"
        title="Xác nhận hủy lịch học?"
        description={
          cancelTarget
            ? `Lịch "${cancelTarget.schedule.name}" tại phòng ${roomNameMap.get(cancelTarget.roomId) ?? cancelTarget.roomId} sẽ bị hủy (expectedRevision=${cancelTarget.revision}). Revision cũ vẫn được lưu vết cho tính toán lịch sử.`
            : ''
        }
        confirmLabel="Xác nhận hủy lịch"
        cancelLabel="Giữ lại"
        onCancel={() => setCancelTarget(null)}
        onConfirm={() => void handleConfirmCancel()}
      />
    </div>
  );
}
