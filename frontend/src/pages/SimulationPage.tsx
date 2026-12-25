import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Clock,
  FlaskConical,
  Layers,
  Play,
  RefreshCw,
  Square,
  UserCheck,
  UserX,
} from 'lucide-react';
import { APP_DEFAULTS } from '../config/env';
import { useAppContext } from '../context/appContext';
import { AdapterError } from '../services';
import { readSimulationRunId, rememberSimulationRunId } from '../services/simulationSession';
import type { Classroom, RoomStatus, Scenario, SimulationRun } from '../types/contract';
import { formatDateTimeVN } from '../utils/format';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  ConnectionBadge,
  ControlModeBadge,
  EmptyState,
  ErrorState,
  PresenceBadge,
  ResourceStateBadge,
  Select,
  SkeletonBlock,
  StatusBadge,
  useToast,
} from '../components/ui';

function canRestoreRun(run: SimulationRun, runId: string): boolean {
  return run.runId === runId && run.scope === `DEMO:${runId}` &&
    run.state !== 'STOPPED' && run.state !== 'FAILED';
}

export function SimulationPage() {
  const { adapter, scope, setScope, registerDemoScope, handleAuthError } = useAppContext();
  const { pushToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [errorInfo, setErrorInfo] = useState<{
    message: string;
    code?: string;
    correlationId?: string;
  } | null>(null);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [operatingRooms, setOperatingRooms] = useState<Classroom[]>([]);
  const [runs, setRuns] = useState<SimulationRun[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [demoRoomStatuses, setDemoRoomStatuses] = useState<RoomStatus[]>([]);

  // Form khởi chạy mô phỏng
  const [scenarioId, setScenarioId] = useState('normal');
  const [speed, setSpeed] = useState<1 | 10>(10);
  const [selectedRoomIds, setSelectedRoomIds] = useState<string[]>([]);
  const [starting, setStarting] = useState(false);
  const [updatingPresenceRoom, setUpdatingPresenceRoom] = useState<string | null>(null);
  const [stopTarget, setStopTarget] = useState<SimulationRun | null>(null);

  const pollTimerRef = useRef<number | null>(null);
  const isMock = adapter.mode === 'mock';

  useEffect(() => {
    return () => {
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
      }
    };
  }, []);

  const loadRunStatuses = useCallback(
    async (run: SimulationRun) => {
      try {
        const dash = await adapter.getDashboard({ scope: run.scope });
        setDemoRoomStatuses(dash.rooms);
      } catch (err) {
        handleAuthError(err);
      }
    },
    [adapter, handleAuthError],
  );

  useEffect(() => {
    if (isMock) return;
    const runId = readSimulationRunId();
    if (!runId) return;
    let active = true;

    void adapter.getSimulationRun(runId).then((run) => {
      if (!active || readSimulationRunId() !== runId) return;
      if (!canRestoreRun(run, runId)) {
        rememberSimulationRunId(null);
        return;
      }
      setRuns((current) => current.some((entry) => entry.runId === runId) ? current : [run, ...current]);
      setSelectedRunId((current) => current ?? runId);
      registerDemoScope(run.scope);
      void loadRunStatuses(run);
    }).catch((err: unknown) => {
      if (!active) return;
      if (err instanceof AdapterError && err.status === 404 && readSimulationRunId() === runId) {
        rememberSimulationRunId(null);
      }
      handleAuthError(err);
    });

    return () => { active = false; };
  }, [adapter, handleAuthError, isMock, loadRunStatuses, registerDemoScope]);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setErrorInfo(null);
    try {
      const [scenRes, roomsRes] = await Promise.all([
        adapter.listScenarios({ limit: 25 }),
        adapter.listClassrooms({ scope: APP_DEFAULTS.DEFAULT_SCOPE, limit: 100 }),
      ]);
      setScenarios(scenRes.items);
      const activeRooms = roomsRes.items.filter((r) => r.active);
      setOperatingRooms(activeRooms);
      setSelectedRoomIds((prev) =>
        prev.length > 0 ? prev : activeRooms.slice(0, 2).map((r) => r.roomId),
      );
      if (scenRes.items.length > 0) {
        setScenarioId((prev) =>
          scenRes.items.some((s) => s.scenarioId === prev) ? prev : scenRes.items[0].scenarioId,
        );
      }

      if (adapter.listMockSimulationRuns) {
        const mockRuns = adapter.listMockSimulationRuns();
        setRuns(mockRuns);
        if (mockRuns.length > 0 && !selectedRunId) {
          setSelectedRunId(mockRuns[0].runId);
          await loadRunStatuses(mockRuns[0]);
        }
      }
    } catch (err) {
      if (handleAuthError(err)) return;
      if (err instanceof AdapterError) {
        setErrorInfo({ message: err.message, code: err.code, correlationId: err.correlationId });
      } else {
        setErrorInfo({ message: 'Không thể tải danh sách kịch bản mô phỏng.', code: 'UNKNOWN_ERROR' });
      }
    } finally {
      setLoading(false);
    }
  }, [adapter, handleAuthError, loadRunStatuses, selectedRunId]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const activeRun = runs.find((r) => r.runId === selectedRunId) ?? null;

  const refreshRun = useCallback(
    async (runId: string) => {
      try {
        const updated = await adapter.getSimulationRun(runId);
        if (adapter.mode === 'aws' && readSimulationRunId() === runId && !canRestoreRun(updated, runId)) {
          rememberSimulationRunId(null);
        }
        setRuns((prev) => {
          const exists = prev.some((r) => r.runId === updated.runId);
          return exists
            ? prev.map((r) => (r.runId === updated.runId ? updated : r))
            : [updated, ...prev];
        });
        await loadRunStatuses(updated);
        return updated;
      } catch (err) {
        if (adapter.mode === 'aws' && err instanceof AdapterError && err.status === 404 && readSimulationRunId() === runId) {
          rememberSimulationRunId(null);
        }
        handleAuthError(err);
        return null;
      }
    },
    [adapter, handleAuthError, loadRunStatuses],
  );

  const toggleSourceRoom = (roomId: string) => {
    setSelectedRoomIds((prev) =>
      prev.includes(roomId) ? prev.filter((id) => id !== roomId) : [...prev, roomId],
    );
  };

  const handleStart = async (event: FormEvent) => {
    event.preventDefault();
    if (selectedRoomIds.length === 0) {
      pushToast({
        variant: 'warning',
        title: 'Chưa chọn phòng học',
        description: 'Chọn ít nhất 1 phòng vận hành để tạo snapshot mô phỏng.',
      });
      return;
    }

    setStarting(true);
    try {
      const created = await adapter.startSimulation({
        scenarioId,
        speed,
        roomIds: selectedRoomIds,
      });
      if (!isMock && canRestoreRun(created, created.runId)) rememberSimulationRunId(created.runId);
      registerDemoScope(created.scope);
      setRuns((prev) => [created, ...prev]);
      setSelectedRunId(created.runId);
      pushToast({
        variant: 'info',
        title: `Đã khởi chạy phiên ${created.runId}`,
        description: `Phạm vi độc lập ${created.scope} · Tốc độ ${created.speed}x`,
      });

      // Poll chuyển PENDING -> RUNNING
      pollTimerRef.current = window.setTimeout(() => {
        void refreshRun(created.runId);
      }, 300);
    } catch (err) {
      if (handleAuthError(err)) return;
      pushToast({
        variant: 'error',
        title: 'Không thể khởi chạy mô phỏng',
        description: err instanceof AdapterError ? `[${err.code}] ${err.message}` : 'Lỗi không xác định.',
      });
    } finally {
      setStarting(false);
    }
  };

  const handleSetPresence = async (run: SimulationRun, demoRoomId: string, present: boolean) => {
    setUpdatingPresenceRoom(demoRoomId);
    try {
      const updated = await adapter.setSimulationPresence(run.runId, {
        roomId: demoRoomId,
        present,
      });
      setRuns((prev) => prev.map((r) => (r.runId === updated.runId ? updated : r)));
      await loadRunStatuses(updated);
      pushToast({
        variant: 'success',
        title: `Đã gửi trạng thái hiện diện (${present ? 'Có người' : 'Vắng mặt'})`,
        description: `Phòng ${demoRoomId} trong phạm vi ${run.scope}.`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      pushToast({
        variant: 'error',
        title: 'Không thể cập nhật hiện diện mô phỏng',
        description: err instanceof AdapterError ? `[${err.code}] ${err.message}` : 'Lỗi không xác định.',
      });
    } finally {
      setUpdatingPresenceRoom(null);
    }
  };

  const handleConfirmStop = async () => {
    if (!stopTarget) return;
    const target = stopTarget;
    setStopTarget(null);
    try {
      const stopping = await adapter.stopSimulationRun(target.runId);
      setRuns((prev) => prev.map((r) => (r.runId === stopping.runId ? stopping : r)));
      if (scope === target.scope) {
        setScope(APP_DEFAULTS.DEFAULT_SCOPE);
      }
      pushToast({
        variant: 'warning',
        title: `Đang dừng phiên ${target.runId}`,
        description: 'Hệ thống sẽ vô hiệu hóa epoch mô phỏng cũ.',
      });
      pollTimerRef.current = window.setTimeout(() => {
        void refreshRun(target.runId);
      }, 300);
    } catch (err) {
      if (handleAuthError(err)) return;
      pushToast({
        variant: 'error',
        title: 'Không thể dừng phiên mô phỏng',
        description: err instanceof AdapterError ? `[${err.code}] ${err.message}` : 'Lỗi không xác định.',
      });
    }
  };

  return (
    <div className="space-y-5">
      {isMock && (
        <Alert variant="warning" title="Mô phỏng giao diện cục bộ (Mock Mode)">
          Trang này thực hiện mô phỏng luồng API trên giao diện local theo OpenAPI Contract;{' '}
          <strong>không phải simulator MQTT/TLS thật kết nối AWS IoT Core</strong>. Dữ liệu{' '}
          <code className="font-mono text-xs">DEMO:&lt;runId&gt;</code> luôn tách biệt hoàn toàn
          khỏi <code className="font-mono text-xs">OPERATING</code>.
        </Alert>
      )}

      {loading ? (
        <Card className="space-y-3">
          <SkeletonBlock className="h-6 w-52" />
          <SkeletonBlock className="h-24 w-full" />
        </Card>
      ) : errorInfo ? (
        <ErrorState
          title="Không thể tải trang mô phỏng"
          message={errorInfo.message}
          code={errorInfo.code}
          correlationId={errorInfo.correlationId}
          onRetry={() => void loadInitial()}
        />
      ) : (
        <>
          {/* Khởi chạy phiên mô phỏng mới */}
          <Card className="space-y-4">
            <CardHeader
              title="Khởi chạy phiên mô phỏng (DEMO Scope)"
              subtitle="Hệ số 1x/10x chỉ tăng tốc đồng hồ nghiệp vụ lịch học và thời gian chờ vắng mặt; không tăng tốc timeout ACK hay heartbeat."
            />

            <form onSubmit={(e) => void handleStart(e)} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Select
                  id="sim-scenario-select"
                  label="Kịch bản mô phỏng"
                  value={scenarioId}
                  onChange={(e) => setScenarioId(e.target.value)}
                  options={scenarios.map((s) => ({ value: s.scenarioId, label: s.name }))}
                />
                <Select
                  id="sim-speed-select"
                  label="Tốc độ đồng hồ nghiệp vụ"
                  value={String(speed)}
                  onChange={(e) => setSpeed(Number(e.target.value) as 1 | 10)}
                  options={[
                    { value: '1', label: '1x — Thời gian thực' },
                    { value: '10', label: '10x — Tăng tốc lịch học & grace period' },
                  ]}
                />
              </div>

              {scenarios.find((s) => s.scenarioId === scenarioId) && (
                <p className="rounded-md border-[1.5px] border-[#141A17]/30 bg-[#F3F5F4] px-3 py-2 text-xs text-[#18382E]">
                  {scenarios.find((s) => s.scenarioId === scenarioId)?.description}
                </p>
              )}

              <fieldset className="space-y-2">
                <legend className="font-heading text-xs font-bold uppercase tracking-wide text-[#18382E]">
                  Chọn phòng vận hành để chụp snapshot *
                </legend>
                <div className="flex flex-wrap gap-2">
                  {operatingRooms.map((room) => {
                    const checked = selectedRoomIds.includes(room.roomId);
                    return (
                      <label
                        key={room.roomId}
                        className={`inline-flex items-center gap-2 rounded-md border-2 border-[#141A17] px-3 py-1.5 text-xs font-heading font-semibold cursor-pointer ${
                          checked
                            ? 'bg-[#A5E8C5] text-[#141A17] shadow-[2px_2px_0px_#141A17]'
                            : 'bg-[#FFFFFF] text-[#141A17]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSourceRoom(room.roomId)}
                          className="h-3.5 w-3.5 accent-[#18382E]"
                        />
                        {room.name}
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  leftIcon={<Play className="h-4 w-4" />}
                  loading={starting}
                >
                  Khởi chạy mô phỏng
                </Button>
              </div>
            </form>
          </Card>

          {/* Danh sách phiên mô phỏng & điều khiển hiện diện */}
          {runs.length === 0 ? (
            <EmptyState
              title="Chưa có phiên mô phỏng nào"
              description="Chọn kịch bản và nhấn 'Khởi chạy mô phỏng' để tạo một scope DEMO:<runId> độc lập."
            />
          ) : (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              {/* Cột danh sách phiên */}
              <Card className="space-y-3">
                <CardHeader title="Các phiên mô phỏng" subtitle="Chọn phiên để điều khiển hiện diện" />
                <div className="space-y-2">
                  {runs.map((run) => {
                    const isSelected = run.runId === activeRun?.runId;
                    return (
                      <button
                        key={run.runId}
                        type="button"
                        onClick={() => {
                            if (!isMock) {
                              rememberSimulationRunId(canRestoreRun(run, run.runId) ? run.runId : null);
                            }
                          setSelectedRunId(run.runId);
                          void refreshRun(run.runId);
                        }}
                        className={`w-full rounded-md border-2 border-[#141A17] p-3 text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-[#A5E8C5]/50 shadow-[3px_3px_0px_#141A17]'
                            : 'bg-[#FFFFFF] hover:bg-[#F3F5F4]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-[#141A17]">
                            {run.runId}
                          </span>
                          <StatusBadge
                            tone={
                              run.state === 'RUNNING'
                                ? 'mint'
                                : run.state === 'STOPPED' || run.state === 'FAILED'
                                  ? 'sage'
                                  : 'warning'
                            }
                            label={run.state}
                          />
                        </div>
                        <p className="mt-1 text-xs font-semibold text-[#18382E]">
                          Kịch bản: {run.scenarioId} · {run.speed}x
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-[#18382E]/80">
                          {run.scope}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </Card>

              {/* Cột chi tiết phiên đang chọn & điều khiển hiện diện */}
              <Card className="lg:col-span-2 space-y-4">
                {activeRun ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-[#141A17]/15 pb-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <FlaskConical className="h-4 w-4 text-[#18382E]" aria-hidden="true" />
                          <h2 className="font-heading text-base font-bold text-[#141A17]">
                            Phiên {activeRun.runId}
                          </h2>
                          <StatusBadge
                            tone={activeRun.state === 'RUNNING' ? 'mint' : 'warning'}
                            label={activeRun.state}
                          />
                        </div>
                        <p className="text-xs text-[#18382E] flex flex-wrap items-center gap-3">
                          <span className="inline-flex items-center gap-1">
                            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                            Scope: <strong>{activeRun.scope}</strong>
                          </span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            Đồng hồ mô phỏng: <strong>{formatDateTimeVN(activeRun.simulatedAt)}</strong>
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                          onClick={() => void refreshRun(activeRun.runId)}
                        >
                          Polling
                        </Button>
                        <Button
                          variant={scope === activeRun.scope ? 'accent' : 'secondary'}
                          size="sm"
                          leftIcon={<Layers className="h-3.5 w-3.5" />}
                          onClick={() => {
                            registerDemoScope(activeRun.scope);
                            const nextScope =
                              scope === activeRun.scope
                                ? APP_DEFAULTS.DEFAULT_SCOPE
                                : activeRun.scope;
                            setScope(nextScope);
                            pushToast({
                              variant: 'info',
                              title: `Đã chuyển phạm vi ứng dụng sang ${nextScope}`,
                            });
                          }}
                        >
                          {scope === activeRun.scope ? 'Quay về OPERATING' : 'Xem Scope này'}
                        </Button>
                        {activeRun.state !== 'STOPPED' && activeRun.state !== 'FAILED' && (
                          <Button
                            variant="danger"
                            size="sm"
                            leftIcon={<Square className="h-3.5 w-3.5" />}
                            onClick={() => setStopTarget(activeRun)}
                          >
                            Dừng phiên
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* Điều chỉnh hiện diện theo từng phòng mô phỏng */}
                    <div className="space-y-3">
                      <h3 className="font-heading text-xs font-bold uppercase tracking-wide text-[#18382E]">
                        Điều chỉnh cảm biến hiện diện theo phòng (PUT /simulation/runs/{'{runId}'}/presence)
                      </h3>

                      {demoRoomStatuses.length === 0 ? (
                        <p className="text-xs text-[#18382E]">
                          Nhấn Polling để đồng bộ trạng thái phòng mô phỏng.
                        </p>
                      ) : (
                        <div className="space-y-3">
                          {demoRoomStatuses.map((room) => {
                            const mapping = activeRun.rooms.find((m) => m.roomId === room.roomId);
                            const disabled =
                              activeRun.state === 'STOPPED' || activeRun.state === 'FAILED';
                            return (
                              <div
                                key={room.roomId}
                                className="rounded-lg border-2 border-[#141A17] bg-[#F3F5F4] p-3.5 space-y-2.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div>
                                    <p className="font-mono text-sm font-bold text-[#141A17]">
                                      {room.roomId}
                                    </p>
                                    {mapping && (
                                      <p className="text-[11px] text-[#18382E]">
                                        Bản sao từ phòng nguồn: {mapping.sourceRoomId}
                                      </p>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <ConnectionBadge state={room.connection} />
                                    <PresenceBadge status={room.presence} />
                                    <ControlModeBadge mode={room.controlMode} />
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {room.deviceStates.map((ds) => (
                                      <span
                                        key={ds.deviceId}
                                        className="inline-flex items-center gap-1 rounded border border-[#141A17]/30 bg-[#FFFFFF] px-2 py-0.5 text-xs"
                                      >
                                        <span className="font-mono">{ds.deviceId}</span>
                                        <ResourceStateBadge state={ds.reported} />
                                      </span>
                                    ))}
                                  </div>

                                  <div className="flex items-center gap-2">
                                    <Button
                                      variant="accent"
                                      size="sm"
                                      disabled={disabled}
                                      loading={updatingPresenceRoom === room.roomId}
                                      leftIcon={<UserCheck className="h-3.5 w-3.5" />}
                                      onClick={() => void handleSetPresence(activeRun, room.roomId, true)}
                                    >
                                      Có người
                                    </Button>
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      disabled={disabled}
                                      loading={updatingPresenceRoom === room.roomId}
                                      leftIcon={<UserX className="h-3.5 w-3.5" />}
                                      onClick={() => void handleSetPresence(activeRun, room.roomId, false)}
                                    >
                                      Vắng mặt
                                    </Button>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-[#18382E]">Chọn một phiên mô phỏng ở cột bên trái.</p>
                )}
              </Card>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={Boolean(stopTarget)}
        tone="danger"
        title="Xác nhận dừng phiên mô phỏng?"
        description={
          stopTarget
            ? `Phiên ${stopTarget.runId} (${stopTarget.scope}) sẽ chuyển sang STOPPING → STOPPED và vô hiệu hóa stream epoch cũ.`
            : ''
        }
        confirmLabel="Dừng phiên"
        cancelLabel="Tiếp tục chạy"
        onCancel={() => setStopTarget(null)}
        onConfirm={() => void handleConfirmStop()}
      />
    </div>
  );
}
