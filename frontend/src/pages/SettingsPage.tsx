import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Clock,
  Lock,
  LogOut,
  RefreshCw,
  Save,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { APP_DEFAULTS } from '../config/env';
import { useAppContext } from '../context/appContext';
import { AdapterError } from '../services';
import type { Settings } from '../types/contract';
import { formatDateTimeVN } from '../utils/format';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  ErrorState,
  Input,
  SkeletonBlock,
  StatusBadge,
  useToast,
} from '../components/ui';

export function SettingsPage() {
  const { adapter, session, logout, handleAuthError, simulateSessionExpiry } = useAppContext();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [errorInfo, setErrorInfo] = useState<{
    message: string;
    code?: string;
    correlationId?: string;
  } | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);

  const [graceInput, setGraceInput] = useState('5');
  const [overrideInput, setOverrideInput] = useState('30');
  const [fieldErrors, setFieldErrors] = useState<{ grace?: string; override?: string }>({});
  const [submitError, setSubmitError] = useState<{
    message: string;
    code?: string;
    correlationId?: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  const isMock = adapter.mode === 'mock';

  const fetchSettings = useCallback(async () => {
    setLoading(true);
    setErrorInfo(null);
    try {
      const data = await adapter.getSettings();
      setSettings(data);
      setGraceInput(String(data.absenceGraceMinutes));
      setOverrideInput(String(data.defaultOverrideMinutes));
    } catch (err) {
      if (handleAuthError(err)) return;
      if (err instanceof AdapterError) {
        setErrorInfo({ message: err.message, code: err.code, correlationId: err.correlationId });
      } else {
        setErrorInfo({ message: 'Không thể tải cấu hình hệ thống.', code: 'UNKNOWN_ERROR' });
      }
    } finally {
      setLoading(false);
    }
  }, [adapter, handleAuthError]);

  useEffect(() => {
    void fetchSettings();
  }, [fetchSettings]);

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!settings) return;
    setSubmitError(null);

    const graceNum = Number(graceInput);
    const overrideNum = Number(overrideInput);
    const nextErrors: { grace?: string; override?: string } = {};

    if (!Number.isInteger(graceNum) || graceNum < 0) {
      nextErrors.grace = 'Thời gian chờ vắng mặt phải là số nguyên >= 0 phút.';
    }
    if (
      !Number.isInteger(overrideNum) ||
      overrideNum < APP_DEFAULTS.OVERRIDE_MIN_MINUTES ||
      overrideNum > APP_DEFAULTS.OVERRIDE_MAX_MINUTES
    ) {
      nextErrors.override = `Thời lượng override mặc định phải là số nguyên từ ${APP_DEFAULTS.OVERRIDE_MIN_MINUTES} đến ${APP_DEFAULTS.OVERRIDE_MAX_MINUTES} phút.`;
    }
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSaving(true);
    try {
      const updated = await adapter.updateSettings({
        absenceGraceMinutes: graceNum,
        defaultOverrideMinutes: overrideNum,
        expectedRevision: settings.revision,
      });
      setSettings(updated);
      setGraceInput(String(updated.absenceGraceMinutes));
      setOverrideInput(String(updated.defaultOverrideMinutes));
      pushToast({
        variant: 'success',
        title: 'Đã lưu cấu hình vận hành',
        description: `Revision ${updated.revision} · Grace ${updated.absenceGraceMinutes} phút · Override ${updated.defaultOverrideMinutes} phút`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      if (err instanceof AdapterError) {
        setSubmitError({
          message: err.message,
          code: err.code,
          correlationId: err.correlationId,
        });
      } else {
        setSubmitError({ message: 'Không thể cập nhật cấu hình.', code: 'UNKNOWN_ERROR' });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  if (loading) {
    return (
      <Card className="space-y-3">
        <SkeletonBlock className="h-6 w-56" />
        <SkeletonBlock className="h-24 w-full" />
      </Card>
    );
  }

  if (errorInfo || !settings) {
    return (
      <ErrorState
        title="Không thể tải cài đặt hệ thống"
        message={errorInfo?.message ?? 'Lỗi không xác định.'}
        code={errorInfo?.code}
        correlationId={errorInfo?.correlationId}
        onRetry={() => void fetchSettings()}
      />
    );
  }

  const readOnlyRows: Array<{ label: string; value: string; note: string }> = [
    {
      label: 'Chu kỳ polling frontend',
      value: `${settings.frontendPollingSeconds} giây`,
      note: 'Không kích hoạt truy vấn Athena khi polling',
    },
    {
      label: 'Chu kỳ heartbeat cảm biến',
      value: `${settings.sensorHeartbeatSeconds} giây`,
      note: 'Cảm biến gửi nhịp sống định kỳ',
    },
    {
      label: 'Ngưỡng mất kết nối (Offline)',
      value: `${settings.offlineThresholdSeconds} giây`,
      note: 'Quá ngưỡng sẽ kích hoạt SCHEDULE_FALLBACK',
    },
    {
      label: 'Timeout chờ ACK lệnh',
      value: `${settings.ackTimeoutSeconds} giây`,
      note: 'Đo theo thời gian thực (không tăng tốc khi demo 10x)',
    },
    {
      label: 'Số lần thử lại tối đa (maxRetries)',
      value: `${settings.maxRetries} lần`,
      note: 'Attempt 0 là lần đầu, 1 và 2 là hai lần retry',
    },
    {
      label: 'Thời hạn tối đa phiên quản trị',
      value: `${settings.adminSessionHours} giờ`,
      note: 'Quản lý tại backend (AdminSessions)',
    },
    {
      label: 'Chu kỳ đánh giá lịch học',
      value: `${settings.scheduledEvaluationMinutes} phút`,
      note: 'EventBridge kích hoạt định kỳ',
    },
    {
      label: 'Múi giờ hiển thị / lưu trữ',
      value: `${settings.displayTimezone} / ${settings.storageTimezone}`,
      note: 'Lưu ISO 8601 UTC (Z), hiển thị giờ Việt Nam',
    },
  ];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Khối 1: Các trường ĐƯỢC PHÉP chỉnh sửa theo SettingsUpdate */}
        <Card className="lg:col-span-2 space-y-4">
          <CardHeader
            title="Thông số vận hành được phép cấu hình"
            subtitle={`Chỉ cho phép chỉnh sửa 2 trường trong schema SettingsUpdate kèm expectedRevision = ${settings.revision}.`}
            action={
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={() => void fetchSettings()}
              >
                Tải lại
              </Button>
            }
          />

          {submitError && (
            <Alert
              variant="error"
              title={`Cập nhật thất bại (${submitError.code ?? 'ERROR'})`}
              correlationId={submitError.correlationId}
            >
              {submitError.message}
            </Alert>
          )}

          <form onSubmit={(e) => void handleSave(e)} className="space-y-4" noValidate>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                id="settings-grace-minutes"
                label="Thời gian chờ vắng mặt — absenceGraceMinutes (phút)"
                type="number"
                min={0}
                value={graceInput}
                onChange={(e) => setGraceInput(e.target.value)}
                hint="Mặc định 5 phút. Khi phòng có người trở nên vắng, chờ đủ thời gian này trước khi tắt."
                error={fieldErrors.grace}
                disabled={saving}
              />
              <Input
                id="settings-override-minutes"
                label="Thời lượng override mặc định — defaultOverrideMinutes (phút)"
                type="number"
                min={APP_DEFAULTS.OVERRIDE_MIN_MINUTES}
                max={APP_DEFAULTS.OVERRIDE_MAX_MINUTES}
                value={overrideInput}
                onChange={(e) => setOverrideInput(e.target.value)}
                hint={`Biên hợp lệ theo contract: ${APP_DEFAULTS.OVERRIDE_MIN_MINUTES}–${APP_DEFAULTS.OVERRIDE_MAX_MINUTES} phút (mặc định 30 phút).`}
                error={fieldErrors.override}
                disabled={saving}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-[#141A17]/15 pt-3">
              <span className="font-mono text-xs text-[#18382E]">
                expectedRevision: <strong>{settings.revision}</strong>
              </span>
              <Button
                type="submit"
                variant="primary"
                leftIcon={<Save className="h-4 w-4" />}
                loading={saving}
              >
                Lưu cấu hình
              </Button>
            </div>
          </form>
        </Card>

        {/* Khối 2: Thông tin phiên quản trị hiện hành */}
        <Card tone="sage" className="space-y-4">
          <CardHeader
            title="Phiên làm việc hiện hành"
            subtitle="Hệ thống hỗ trợ 1 tài khoản quản trị viên duy nhất theo FR-01"
          />

          {session ? (
            <div className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#18382E]">Tài khoản</span>
                <StatusBadge
                  tone="mint"
                  label={session.username}
                  icon={<UserCheck className="h-3.5 w-3.5" />}
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[#18382E]">Hết hạn phiên</span>
                <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#141A17]">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  {formatDateTimeVN(session.expiresAt)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[#18382E]">Chế độ nguồn dữ liệu</span>
                <span className="font-heading font-bold text-[#141A17]">
                  {isMock ? 'Mock Mode (Local)' : 'AWS Mode'}
                </span>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#18382E]">Không có thông tin phiên.</p>
          )}

          <div className="space-y-2 border-t-2 border-[#141A17]/15 pt-3">
            <Button
              variant="danger"
              size="sm"
              className="w-full"
              leftIcon={<LogOut className="h-4 w-4" />}
              onClick={() => void handleLogout()}
            >
              Đăng xuất phiên hiện tại
            </Button>

            {isMock && (
              <Button
                variant="secondary"
                size="sm"
                className="w-full"
                leftIcon={<ShieldAlert className="h-4 w-4" />}
                onClick={() => {
                  simulateSessionExpiry();
                  navigate('/login', { replace: true, state: { from: '/settings', reason: 'expired' } });
                }}
              >
                Giả lập hết hạn phiên (Mock)
              </Button>
            )}
          </div>
        </Card>
      </div>

      {/* Khối 3: Các thông số hệ thống chỉ đọc theo contract */}
      <Card className="space-y-3">
        <CardHeader
          title="Thông số hệ thống cố định theo Contract (Chỉ đọc)"
          subtitle="Các tham số này thuộc chính sách vận hành đã duyệt và không nằm trong SettingsUpdate."
          action={<StatusBadge tone="sage" label="Chỉ đọc" icon={<Lock className="h-3.5 w-3.5" />} />}
        />

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {readOnlyRows.map((row) => (
            <div
              key={row.label}
              className="flex items-start justify-between gap-3 rounded-md border-[1.5px] border-[#141A17]/35 bg-[#F3F5F4] px-3.5 py-2.5"
            >
              <div>
                <p className="font-heading text-xs font-bold text-[#141A17]">{row.label}</p>
                <p className="text-[11px] text-[#18382E]/85">{row.note}</p>
              </div>
              <span className="font-mono text-xs font-bold text-[#18382E] whitespace-nowrap">
                {row.value}
              </span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
