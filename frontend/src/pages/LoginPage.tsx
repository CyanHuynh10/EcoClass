import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Database, KeyRound, LogIn, ShieldAlert } from 'lucide-react';
import { useAppContext } from '../context/appContext';
import { AdapterError, MOCK_LOCAL_CREDENTIALS } from '../services';
import { Alert, Button, Card, EcoClassLogo, Input, StatusBadge, useToast } from '../components/ui';

interface LoginLocationState {
  from?: string;
  reason?: 'expired' | 'required';
}

export function LoginPage() {
  const { adapter, authStatus, login } = useAppContext();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const state = (location.state as LoginLocationState | null) ?? null;
  const redirectTo = state?.from && state.from !== '/login' ? state.from : '/';

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({});
  const [submitError, setSubmitError] = useState<{
    message: string;
    code?: string;
    correlationId?: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isMock = adapter.mode === 'mock';

  if (authStatus === 'authenticated') {
    return <Navigate to={redirectTo} replace />;
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitError(null);

    const nextErrors: { username?: string; password?: string } = {};
    if (!username.trim()) {
      nextErrors.username = 'Vui lòng nhập tên đăng nhập quản trị viên.';
    }
    if (!password) {
      nextErrors.password = 'Vui lòng nhập mật khẩu.';
    }
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSubmitting(true);
    try {
      const nextSession = await login({ username: username.trim(), password });
      pushToast({
        variant: 'success',
        title: 'Đăng nhập thành công',
        description: `Phiên làm việc của ${nextSession.username} đã sẵn sàng.`,
      });
      navigate(redirectTo, { replace: true });
    } catch (err) {
      if (err instanceof AdapterError) {
        setSubmitError({
          message: err.message,
          code: err.code,
          correlationId: err.correlationId,
        });
      } else {
        setSubmitError({
          message: 'Không thể thực hiện đăng nhập. Vui lòng thử lại.',
          code: 'LOGIN_FAILED',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleFillMockCredentials = () => {
    setUsername(MOCK_LOCAL_CREDENTIALS.username);
    setPassword(MOCK_LOCAL_CREDENTIALS.password);
    setFieldErrors({});
    setSubmitError(null);
  };

  return (
    <div className="flex min-h-screen items-center justify-center eco-canvas-grid p-4">
      <div className="w-full max-w-md space-y-4">
        <div className="flex justify-center">
          <EcoClassLogo size="lg" />
        </div>

        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="font-heading text-xl font-bold text-[#141A17]">Đăng nhập quản trị</h1>
            <StatusBadge
              tone={isMock ? 'mint' : 'forest'}
              label={isMock ? 'Mock Mode' : 'AWS Mode'}
              icon={<Database className="h-3.5 w-3.5" />}
            />
          </div>

          {(authStatus === 'expired' || state?.reason === 'expired') && (
            <Alert variant="warning" title="Phiên đăng nhập đã hết hạn">
              Phiên quản trị trước đó đã hết hạn hoặc bị thu hồi (SESSION_EXPIRED). Vui lòng đăng
              nhập lại để tiếp tục.
            </Alert>
          )}

          {isMock && (
            <Alert variant="info" title="Xác thực mô phỏng cục bộ (Mock Mode)">
              Biểu mẫu này kiểm thử luồng phiên theo OpenAPI Contract tại local;{' '}
              <strong>không phải bảo mật vận hành</strong> và không dùng tài khoản quản trị AWS
              thật.
            </Alert>
          )}

          {submitError && (
            <Alert
              variant="error"
              title={`Đăng nhập không thành công (${submitError.code ?? 'ERROR'})`}
              correlationId={submitError.correlationId}
            >
              {submitError.message}
            </Alert>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5" noValidate>
            <Input
              id="login-username"
              label="Tên quản trị viên"
              autoComplete="username"
              placeholder={isMock ? MOCK_LOCAL_CREDENTIALS.username : 'Nhập tên tài khoản'}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              error={fieldErrors.username}
              disabled={submitting}
            />

            <Input
              id="login-password"
              label="Mật khẩu"
              type="password"
              autoComplete="current-password"
              placeholder="Nhập mật khẩu"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={fieldErrors.password}
              disabled={submitting}
            />

            <Button
              type="submit"
              variant="primary"
              className="w-full"
              loading={submitting}
              leftIcon={<LogIn className="h-4 w-4" />}
            >
              Đăng nhập
            </Button>
          </form>

          {isMock && (
            <div className="rounded-md border-2 border-[#141A17] bg-[#F3F5F4] p-3 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-heading font-bold text-[#18382E]">
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  Tài khoản giả lập kiểm thử cục bộ
                </span>
                <button
                  type="button"
                  onClick={handleFillMockCredentials}
                  className="rounded border-[1.5px] border-[#141A17] bg-[#A5E8C5] px-2 py-0.5 font-heading text-[11px] font-bold text-[#141A17] hover:bg-[#8de0b5] cursor-pointer"
                >
                  Điền nhanh
                </button>
              </div>
              <p className="font-mono text-[#141A17]">
                username: <strong>{MOCK_LOCAL_CREDENTIALS.username}</strong> · password:{' '}
                <strong>{MOCK_LOCAL_CREDENTIALS.password}</strong>
              </p>
            </div>
          )}

          {!isMock && (
            <div className="flex items-start gap-2 rounded-md border-[1.5px] border-[#141A17]/30 bg-[#F3F5F4] p-2.5 text-xs text-[#18382E]">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Phiên sử dụng cookie HttpOnly/Secure (tối đa 8 giờ) và header X-CSRF-Token từ API
                AWS.
              </span>
            </div>
          )}

          <div className="flex justify-end border-t-2 border-[#141A17]/15 pt-2.5 text-xs">
            <Link
              to="/design-system"
              className="font-heading font-semibold text-[#18382E] hover:underline"
            >
              Xem thư viện Design System
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
