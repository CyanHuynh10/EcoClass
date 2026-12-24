import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Ban,
  Clock,
  Power,
  PowerOff,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { APP_DEFAULTS } from '../config/env';
import { useAppContext } from '../context/appContext';
import { AdapterError, type MockAckBehavior } from '../services';
import type { Classroom, Command, DesiredState, Device, RoomStatus } from '../types/contract';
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
  EmptyState,
  ErrorState,
  Input,
  PresenceBadge,
  ResourceStateBadge,
  Select,
  SkeletonBlock,
  StatusBadge,
  useToast,
} from '../components/ui';

interface TrackedOverride {
  overrideId: string;
  roomId: string;
  deviceId: string | null;
  desired: DesiredState;
  expiresAt: string;
}

const ACK_BEHAVIOR_OPTIONS: ReadonlyArray<{ value: MockAckBehavior; label: string }> = [
  { value: 'ack', label: 'Bình thường — Phản hồi ACK (ACKNOWLEDGED)' },
  { value: 'timeout', label: 'Giả lập quá hạn — Retry 0→1→2 rồi TIMED_OUT' },
  { value: 'error', label: 'Giả lập lỗi thiết bị — Trả về ERROR' },
  { value: 'partial', label: 'Giả lập một phần — Phòng nhiều thiết bị PARTIAL' },
];

export function ControlPage() {
  const {
    adapter,
    scope,
    handleAuthError,
    mockAckBehavior,
    setMockAckBehavior,
  } = useAppContext();
  const { pushToast } = useToast();
  const [searchParams] = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [errorInfo, setErrorInfo] = useState<{
    message: string;
    code?: string;
    correlationId?: string;
  } | null>(null);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [roomStatuses, setRoomStatuses] = useState<RoomStatus[]>([]);
  const [devicesByRoom, setDevicesByRoom] = useState<Map<string, Device[]>>(new Map());
  const [selectedRoomId, setSelectedRoomId] = useState<string>(searchParams.get('roomId') ?? 'ALL');
  const [durationMinutes, setDurationMinutes] = useState<string>(
    String(APP_DEFAULTS.DEFAULT_OVERRIDE_MINUTES),
  );
  const [durationError, setDurationError] = useState<string | null>(null);

  const [trackedOverrides, setTrackedOverrides] = useState<TrackedOverride[]>([]);
  const [trackedCommands, setTrackedCommands] = useState<Command[]>([]);
  const [submittingKey, setSubmittingKey] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<TrackedOverride | null>(null);

  const pollTimersRef = useRef<number[]>([]);
  const isMock = adapter.mode === 'mock';

  const clearPollTimers = useCallback(() => {
    for (const id of pollTimersRef.current) {
      window.clearTimeout(id);
    }
    pollTimersRef.current = [];
  }, []);

  useEffect(() => () => clearPollTimers(), [clearPollTimers]);

  const refreshState = useCallback(async () => {
    setLoading(true);
    setErrorInfo(null);
    try {
      const [dashRes, roomsRes, settingsRes] = await Promise.all([
        adapter.getDashboard({ scope }),
        adapter.listClassrooms({ scope, limit: 100 }),
        adapter.getSettings().catch(() => null),
      ]);
      setClassrooms(roomsRes.items);
      setRoomStatuses(dashRes.rooms);
      if (settingsRes) {
        setDurationMinutes((prev) =>
          prev === String(APP_DEFAULTS.DEFAULT_OVERRIDE_MINUTES)
            ? String(settingsRes.defaultOverrideMinutes)
            : prev,
        );
      }

      const deviceEntries = await Promise.all(
        dashRes.rooms.map(async (r) => {
          try {
            const devPage = await adapter.listDevices(r.roomId, { scope, limit: 100 });
            return [r.roomId, devPage.items] as const;
          } catch {
            return [r.roomId, [] as Device[]] as const;
          }
        }),
      );
      setDevicesByRoom(new Map(deviceEntries));

      if (adapter.listMockActiveOverrides) {
        setTrackedOverrides(adapter.listMockActiveOverrides(scope));
      }
    } catch (err) {
      if (handleAuthError(err)) return;
      if (err instanceof AdapterError) {
        setErrorInfo({ message: err.message, code: err.code, correlationId: err.correlationId });
      } else {
        setErrorInfo({ message: 'Không thể tải trạng thái điều khiển.', code: 'UNKNOWN_ERROR' });
      }
    } finally {
      setLoading(false);
    }
  }, [adapter, scope, handleAuthError]);

  useEffect(() => {
    void refreshState();
  }, [refreshState]);

  const refreshSingleRoom = useCallback(
    async (roomId: string) => {
      try {
        const updated = await adapter.getRoomStatus(roomId, scope);
        setRoomStatuses((prev) => prev.map((r) => (r.roomId === roomId ? updated : r)));
        if (adapter.listMockActiveOverrides) {
          setTrackedOverrides(adapter.listMockActiveOverrides(scope));
        }
      } catch (err) {
        handleAuthError(err);
      }
    },
    [adapter, scope, handleAuthError],
  );

  const pollCommandUntilTerminal = useCallback(
    (command: Command) => {
      const stepPoll = async (attemptStep: number) => {
        try {
          const latest = await adapter.getCommand(command.commandId, scope);
          setTrackedCommands((prev) =>
            prev.map((c) => (c.commandId === latest.commandId ? latest : c)),
          );
          await refreshSingleRoom(latest.roomId);

          if (latest.status === 'PENDING' && attemptStep < 5) {
            const timerId = window.setTimeout(() => {
              void stepPoll(attemptStep + 1);
            }, 450);
            pollTimersRef.current.push(timerId);
          } else if (latest.status === 'ACKNOWLEDGED') {
            pushToast({
              variant: 'success',
              title: `Lệnh ${latest.commandId} đã xác nhận (ACK)`,
              description: 'Thiết bị đã cập nhật trạng thái reported đúng theo desired.',
            });
          } else if (latest.status === 'TIMED_OUT' || latest.status === 'ERROR') {
            pushToast({
              variant: 'error',
              title: `Lệnh ${latest.commandId} kết thúc với trạng thái ${latest.status}`,
              description: 'Không tự đánh dấu ON/OFF vì thiết bị chưa phản hồi ACK hợp lệ.',
            });
          } else if (latest.status === 'PARTIAL') {
            pushToast({
              variant: 'warning',
              title: `Lệnh ${latest.commandId} hoàn tất một phần (PARTIAL)`,
              description: 'Một số thiết bị đã ACK, các thiết bị còn lại quá hạn chờ phản hồi.',
            });
          }
        } catch (err) {
          handleAuthError(err);
        }
      };

      const timerId = window.setTimeout(() => {
        void stepPoll(1);
      }, 400);
      pollTimersRef.current.push(timerId);
    },
    [adapter, scope, refreshSingleRoom, pushToast, handleAuthError],
  );

  const parseDuration = (): number | null => {
    const num = Number(durationMinutes);
    if (
      !Number.isInteger(num) ||
      num < APP_DEFAULTS.OVERRIDE_MIN_MINUTES ||
      num > APP_DEFAULTS.OVERRIDE_MAX_MINUTES
    ) {
      setDurationError(
        `Thời hạn override phải là số nguyên từ ${APP_DEFAULTS.OVERRIDE_MIN_MINUTES} đến ${APP_DEFAULTS.OVERRIDE_MAX_MINUTES} phút.`,
      );
      return null;
    }
    setDurationError(null);
    return num;
  };

  const handleRoomOverride = async (roomId: string, desired: DesiredState) => {
    const mins = parseDuration();
    if (mins === null) return;
    const key = `room:${roomId}:${desired}`;
    setSubmittingKey(key);
    try {
      const cmd = await adapter.createRoomOverride(roomId, {
        scope,
        desired,
        durationMinutes: mins,
      });
      setTrackedCommands((prev) => [cmd, ...prev.slice(0, 9)]);
      if (cmd.overrideId && cmd.overrideExpiresAt) {
        setTrackedOverrides((prev) => [
          ...prev.filter((o) => !(o.roomId === roomId && o.deviceId === null)),
          {
            overrideId: cmd.overrideId!,
            roomId,
            deviceId: null,
            desired,
            expiresAt: cmd.overrideExpiresAt!,
          },
        ]);
      }
      await refreshSingleRoom(roomId);
      pushToast({
        variant: 'info',
        title: `Đã gửi lệnh ${cmd.commandId} (PENDING)`,
        description: `Đang chờ ACK cho yêu cầu ${desired} toàn phòng (${mins} phút).`,
      });
      pollCommandUntilTerminal(cmd);
    } catch (err) {
      if (handleAuthError(err)) return;
      pushToast({
        variant: 'error',
        title: 'Gửi override toàn phòng thất bại',
        description: err instanceof AdapterError ? `[${err.code}] ${err.message}` : 'Lỗi không xác định.',
      });
    } finally {
      setSubmittingKey(null);
    }
  };

  const handleDeviceOverride = async (
    roomId: string,
    deviceId: string,
    desired: DesiredState,
  ) => {
    const mins = parseDuration();
    if (mins === null) return;
    const key = `dev:${deviceId}:${desired}`;
    setSubmittingKey(key);
    try {
      const cmd = await adapter.createDeviceOverride(roomId, deviceId, {
        scope,
        desired,
        durationMinutes: mins,
      });
      setTrackedCommands((prev) => [cmd, ...prev.slice(0, 9)]);
      if (cmd.overrideId && cmd.overrideExpiresAt) {
        setTrackedOverrides((prev) => [
          ...prev.filter((o) => !(o.roomId === roomId && o.deviceId === deviceId)),
          {
            overrideId: cmd.overrideId!,
            roomId,
            deviceId,
            desired,
            expiresAt: cmd.overrideExpiresAt!,
          },
        ]);
      }
      await refreshSingleRoom(roomId);
      pushToast({
        variant: 'info',
        title: `Đã gửi lệnh ${cmd.commandId} (PENDING)`,
        description: `Thiết bị ${deviceId}: đích ${desired} (${mins} phút) — chờ xác nhận ACK.`,
      });
      pollCommandUntilTerminal(cmd);
    } catch (err) {
      if (handleAuthError(err)) return;
      pushToast({
        variant: 'error',
        title: 'Gửi override thiết bị thất bại',
        description: err instanceof AdapterError ? `[${err.code}] ${err.message}` : 'Lỗi không xác định.',
      });
    } finally {
      setSubmittingKey(null);
    }
  };

  const handleConfirmCancelOverride = async () => {
    if (!cancelTarget) return;
    const target = cancelTarget;
    setCancelTarget(null);
    try {
      const cmd = target.deviceId
        ? await adapter.cancelDeviceOverride(target.roomId, target.deviceId, {
            scope,
            overrideId: target.overrideId,
          })
        : await adapter.cancelRoomOverride(target.roomId, {
            scope,
            overrideId: target.overrideId,
          });
      setTrackedCommands((prev) => [cmd, ...prev.slice(0, 9)]);
      setTrackedOverrides((prev) => prev.filter((o) => o.overrideId !== target.overrideId));
      await refreshSingleRoom(target.roomId);
      pushToast({
        variant: 'info',
        title: `Đang hủy override ${target.overrideId} (PENDING)`,
        description: 'Hệ thống đang đánh giá lại override còn hiệu lực và chế độ tự động.',
      });
      pollCommandUntilTerminal(cmd);
    } catch (err) {
      if (handleAuthError(err)) return;
      pushToast({
        variant: 'error',
        title: 'Hủy override thất bại',
        description: err instanceof AdapterError ? `[${err.code}] ${err.message}` : 'Lỗi không xác định.',
      });
    }
  };

  const roomNameMap = useMemo(
    () => new Map(classrooms.map((c) => [c.roomId, c.name])),
    [classrooms],
  );

  const visibleRooms = useMemo(
    () =>
      selectedRoomId === 'ALL'
        ? roomStatuses
        : roomStatuses.filter((r) => r.roomId === selectedRoomId),
    [roomStatuses, selectedRoomId],
  );

  return (
    <div className="space-y-5">
      {/* Thanh thiết lập thời lượng override & hành vi kiểm thử ACK (Mock Mode) */}
      <Card padded={false} className="p-4 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <Select
              id="control-room-filter"
              label="Chọn phòng điều khiển"
              value={selectedRoomId}
              onChange={(e) => setSelectedRoomId(e.target.value)}
              options={[
                { value: 'ALL', label: `Tất cả phòng (${roomStatuses.length})` },
                ...roomStatuses.map((r) => ({
                  value: r.roomId,
                  label: roomNameMap.get(r.roomId) ?? r.roomId,
                })),
              ]}
              className="min-w-[230px]"
            />

            <div className="w-44">
              <Input
                id="control-duration-input"
                label="Thời hạn override (phút)"
                type="number"
                min={APP_DEFAULTS.OVERRIDE_MIN_MINUTES}
                max={APP_DEFAULTS.OVERRIDE_MAX_MINUTES}
                value={durationMinutes}
                onChange={(e) => {
                  setDurationMinutes(e.target.value);
                  setDurationError(null);
                }}
                error={durationError ?? undefined}
              />
            </div>

            {isMock && (
              <Select
                id="control-mock-ack-select"
                label="Kịch bản phản hồi ACK (Mock Mode)"
                value={mockAckBehavior}
                onChange={(e) => setMockAckBehavior(e.target.value as MockAckBehavior)}
                options={ACK_BEHAVIOR_OPTIONS}
                className="min-w-[300px]"
              />
            )}
          </div>

          <Button
            variant="secondary"
            size="sm"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            loading={loading}
            onClick={() => void refreshState()}
          >
            Làm mới trạng thái
          </Button>
        </div>

        <Alert variant="info" title="Nguyên tắc Desired vs Reported & Thứ tự ưu tiên">
          Mọi lệnh override trả về <strong>202 PENDING</strong> và chỉ cập nhật{' '}
          <strong>Reported</strong> sau khi nhận ACK hợp lệ. Override cấp thiết bị luôn ưu tiên cao
          hơn override toàn phòng; hủy override sẽ tự động đánh giá lại điều kiện hiện hành.
        </Alert>
      </Card>

      {/* Bảng theo dõi lệnh gần đây (Polling ACK / Retry / Timeout) */}
      {trackedCommands.length > 0 && (
        <Card className="space-y-3">
          <CardHeader
            title="Theo dõi phản hồi lệnh (Command Polling)"
            subtitle="Hiển thị trạng thái lệnh, số lần thử lại (attempt 0..2) và thời điểm deadline ACK"
          />
          <div className="space-y-2">
            {trackedCommands.map((cmd) => (
              <div
                key={cmd.commandId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border-2 border-[#141A17] bg-[#F3F5F4] px-3.5 py-2.5 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#141A17]">{cmd.commandId}</span>
                    <CommandStatusBadge status={cmd.status} />
                    <span className="font-semibold text-[#18382E]">
                      Phòng: {roomNameMap.get(cmd.roomId) ?? cmd.roomId}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[#18382E]/90">
                    {cmd.devices.map((d) => (
                      <span key={d.deviceId} className="font-mono">
                        {d.deviceId}: {d.status} (attempt {d.attempt}/{APP_DEFAULTS.MAX_RETRIES} ·
                        reported {d.reported})
                      </span>
                    ))}
                  </div>
                </div>
                <div className="text-right tabular-nums text-[11px] text-[#18382E]">
                  {cmd.deadlineAt && <p>Deadline: {formatTimeVN(cmd.deadlineAt)}</p>}
                  <p>correlationId: {cmd.correlationId}</p>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Danh sách phòng & thiết bị điều khiển */}
      {loading ? (
        <Card className="space-y-3">
          <SkeletonBlock className="h-6 w-52" />
          <SkeletonBlock className="h-28 w-full" />
        </Card>
      ) : errorInfo ? (
        <ErrorState
          title="Không thể tải danh sách điều khiển"
          message={errorInfo.message}
          code={errorInfo.code}
          correlationId={errorInfo.correlationId}
          onRetry={() => void refreshState()}
        />
      ) : visibleRooms.length === 0 ? (
        <EmptyState
          title="Chưa có phòng học để điều khiển"
          description={`Phạm vi ${scope} hiện không có phòng học hoạt động.`}
        />
      ) : (
        <div className="space-y-4">
          {visibleRooms.map((room) => {
            const roomDevices = devicesByRoom.get(room.roomId) ?? [];
            const deviceNameMap = new Map(roomDevices.map((d) => [d.deviceId, d.name]));
            const roomOverride = trackedOverrides.find(
              (o) => o.roomId === room.roomId && o.deviceId === null,
            );

            return (
              <Card key={room.roomId} className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-[#141A17]/15 pb-3">
                  <div className="space-y-1.5">
                    <h2 className="font-heading text-base font-bold text-[#141A17]">
                      {roomNameMap.get(room.roomId) ?? room.roomId}{' '}
                      <span className="font-mono text-xs font-normal text-[#18382E]">
                        ({room.roomId})
                      </span>
                    </h2>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <ConnectionBadge state={room.connection} />
                      <PresenceBadge status={room.presence} />
                      <ControlModeBadge mode={room.controlMode} />
                    </div>
                    {room.warningCodes.length > 0 && (
                      <p className="text-xs font-medium text-[#78350F]">
                        Cảnh báo: {room.warningCodes.map(formatWarningCode).join(' · ')}
                      </p>
                    )}
                  </div>

                  {/* Nút Override toàn phòng */}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="accent"
                      size="sm"
                      leftIcon={<Power className="h-3.5 w-3.5" />}
                      loading={submittingKey === `room:${room.roomId}:ON`}
                      onClick={() => void handleRoomOverride(room.roomId, 'ON')}
                    >
                      Bật cả phòng
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<PowerOff className="h-3.5 w-3.5" />}
                      loading={submittingKey === `room:${room.roomId}:OFF`}
                      onClick={() => void handleRoomOverride(room.roomId, 'OFF')}
                    >
                      Tắt cả phòng
                    </Button>
                    {roomOverride && (
                      <Button
                        variant="danger"
                        size="sm"
                        leftIcon={<Ban className="h-3.5 w-3.5" />}
                        onClick={() => setCancelTarget(roomOverride)}
                      >
                        Hủy override phòng
                      </Button>
                    )}
                  </div>
                </div>

                {roomOverride && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border-[1.5px] border-[#141A17] bg-[#E0F2FE] px-3 py-2 text-xs text-[#0C4A6E]">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                      Override toàn phòng đang hiệu lực: Đích {roomOverride.desired} (
                      <code className="font-mono">{roomOverride.overrideId}</code>)
                    </span>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      Hết hạn: {formatDateTimeVN(roomOverride.expiresAt)}
                    </span>
                  </div>
                )}

                {/* Từng thiết bị trong phòng */}
                {room.deviceStates.length === 0 ? (
                  <p className="text-xs text-[#18382E]">Phòng chưa có thiết bị nào được đăng ký.</p>
                ) : (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {room.deviceStates.map((ds) => {
                      const devOverride = trackedOverrides.find(
                        (o) => o.roomId === room.roomId && o.deviceId === ds.deviceId,
                      );
                      return (
                        <div
                          key={ds.deviceId}
                          className="rounded-lg border-2 border-[#141A17] bg-[#F3F5F4] p-3.5 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="font-heading text-sm font-bold text-[#141A17]">
                                {deviceNameMap.get(ds.deviceId) ?? ds.deviceId}
                              </p>
                              <p className="font-mono text-[11px] text-[#18382E]/85">
                                {ds.deviceId} · gen #{ds.generation} · xác nhận:{' '}
                                {formatTimeVN(ds.observedAt)}
                              </p>
                            </div>
                            <ConnectionBadge state={ds.connection} />
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <StatusBadge tone="sage" label={`Desired: ${ds.desired}`} />
                            <span className="font-bold text-[#18382E]">→</span>
                            <ResourceStateBadge state={ds.reported} />
                            <CommandStatusBadge status={ds.commandStatus} />
                          </div>

                          {devOverride && (
                            <p className="text-[11px] font-semibold text-[#0C4A6E]">
                              Override thiết bị ({devOverride.desired}) · hết hạn{' '}
                              {formatTimeVN(devOverride.expiresAt)}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <Button
                              variant="primary"
                              size="sm"
                              leftIcon={<Power className="h-3.5 w-3.5" />}
                              loading={submittingKey === `dev:${ds.deviceId}:ON`}
                              onClick={() => void handleDeviceOverride(room.roomId, ds.deviceId, 'ON')}
                            >
                              Bật (ON)
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              leftIcon={<PowerOff className="h-3.5 w-3.5" />}
                              loading={submittingKey === `dev:${ds.deviceId}:OFF`}
                              onClick={() => void handleDeviceOverride(room.roomId, ds.deviceId, 'OFF')}
                            >
                              Tắt (OFF)
                            </Button>
                            {devOverride && (
                              <Button
                                variant="danger"
                                size="sm"
                                leftIcon={<Ban className="h-3.5 w-3.5" />}
                                onClick={() => setCancelTarget(devOverride)}
                              >
                                Hủy override
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        tone="danger"
        title="Xác nhận hủy điều khiển thủ công?"
        description={
          cancelTarget
            ? `Hủy override ${cancelTarget.overrideId} (${cancelTarget.deviceId ? `thiết bị ${cancelTarget.deviceId}` : `toàn phòng ${cancelTarget.roomId}`}). Hệ thống sẽ đánh giá lại theo override còn hiệu lực và quy tắc tự động.`
            : ''
        }
        confirmLabel="Xác nhận hủy"
        cancelLabel="Giữ nguyên"
        onCancel={() => setCancelTarget(null)}
        onConfirm={() => void handleConfirmCancelOverride()}
      />
    </div>
  );
}
