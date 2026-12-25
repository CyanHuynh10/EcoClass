import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ToastProvider } from '../components/ui';
import { AppProvider } from '../context/AppProvider';
import { AwsApiAdapter, MockApiAdapter } from '../services';
import { readSimulationRunId, rememberSimulationRunId } from '../services/simulationSession';

function renderApp(initialEntries: string[] = ['/'], authenticated = true) {
  const adapter = new MockApiAdapter({
    latencyMs: 0,
    requireAuth: true,
    initialAuthenticated: authenticated,
  });
  return {
    adapter,
    ...render(
      <MemoryRouter initialEntries={initialEntries}>
        <ToastProvider>
          <AppProvider adapterOverride={adapter}>
            <App />
          </AppProvider>
        </ToastProvider>
      </MemoryRouter>,
    ),
  };
}

describe('Phase 08 Application Interface — End-to-End UI Flows (TC03–TC08)', () => {
  it('Route guard chuyển về /login khi chưa đăng nhập, báo lỗi sai mật khẩu, đăng nhập thành công và đăng xuất (TC03)', async () => {
    const user = userEvent.setup();
    renderApp(['/classrooms'], false);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Đăng nhập quản trị/i })).toBeInTheDocument();
    });
    expect(screen.getByText(/không phải bảo mật vận hành/i)).toBeInTheDocument();

    // Sai mật khẩu -> 401 INVALID_CREDENTIALS
    await user.type(screen.getByLabelText(/Tên quản trị viên/i), 'sai-user');
    await user.type(screen.getByLabelText(/Mật khẩu/i), 'sai-pass');
    await user.click(screen.getByRole('button', { name: /^Đăng nhập$/i }));

    await waitFor(() => {
      expect(screen.getByText(/INVALID_CREDENTIALS/i)).toBeInTheDocument();
    });

    // Điền nhanh tài khoản giả lập cục bộ và đăng nhập -> quay về /classrooms
    await user.click(screen.getByRole('button', { name: /Điền nhanh/i }));
    await user.click(screen.getByRole('button', { name: /^Đăng nhập$/i }));

    await waitFor(() => {
      expect(screen.getByText(/P101 — Giảng đường A1/i)).toBeInTheDocument();
    });

    // Đăng xuất quay về /login
    await user.click(screen.getByRole('button', { name: /^Đăng xuất$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Đăng nhập quản trị/i })).toBeInTheDocument();
    });
  });

  it('Quản lý phòng học và chi tiết phòng: tạo phòng, thêm thiết bị, xác nhận ngừng dùng (TC04)', async () => {
    const user = userEvent.setup();
    renderApp(['/classrooms']);

    await waitFor(() => {
      expect(screen.getByText(/P101 — Giảng đường A1/i)).toBeInTheDocument();
    });

    // Tạo phòng mới
    await user.click(screen.getByRole('button', { name: /Thêm phòng học/i }));
    await user.type(screen.getByLabelText(/Tên phòng học \*/i), 'P501 — Phòng Cloud Lab');
    await user.click(screen.getByRole('button', { name: /^Tạo phòng$/i }));

    await waitFor(() => {
      expect(screen.getByRole('link', { name: /P501 — Phòng Cloud Lab/i })).toBeInTheDocument();
    });

    // Mở chi tiết phòng P101 và thêm thiết bị
    await user.click(screen.getByRole('link', { name: /P101 — Giảng đường A1/i }));
    await waitFor(() => {
      expect(screen.getByText(/Điều hòa trung tâm P101/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Thêm thiết bị/i }));
    await user.type(screen.getByLabelText(/Tên thiết bị \*/i), 'Quạt trần thông minh P101');
    const powerInput = screen.getByLabelText(/Công suất định mức \(W\) \*/i);
    await user.clear(powerInput);
    await user.type(powerInput, '90');
    await user.click(screen.getByRole('button', { name: /^Lưu thiết bị mới$/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/Quạt trần thông minh P101/i).length).toBeGreaterThanOrEqual(1);
    });
  });

  it('Quản lý lịch học: hiển thị lịch qua ngày và báo lỗi 409 SCHEDULE_OVERLAP khi trùng giờ (TC05)', async () => {
    const user = userEvent.setup();
    renderApp(['/schedules']);

    await waitFor(() => {
      expect(screen.getByText(/Trực phòng thử nghiệm qua ngày/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Qua ngày \(\+1\)/i)).toBeInTheDocument();

    // Tạo lịch trùng với sch-p101-weekly-01 (T2 07:30-11:00)
    await user.click(screen.getByRole('button', { name: /Thêm lịch học/i }));
    await user.type(screen.getByLabelText(/Tên lịch học \*/i), 'Ca trùng T2 sáng');
    await user.click(screen.getByText('T2'));
    const startTimeInput = screen.getByLabelText(/Giờ bắt đầu \(HH:mm\)/i);
    const endTimeInput = screen.getByLabelText(/Giờ kết thúc \(HH:mm\)/i);
    await user.clear(startTimeInput);
    await user.type(startTimeInput, '09:00');
    await user.clear(endTimeInput);
    await user.type(endTimeInput, '10:30');
    await user.click(screen.getByRole('button', { name: /^Tạo lịch học$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Không thể lưu lịch \(SCHEDULE_OVERLAP\)/i)).toBeInTheDocument();
    });
  });

  it('Điều khiển thiết bị: gửi override trả về 202 PENDING rồi polling ACK (TC06)', async () => {
    const user = userEvent.setup();
    renderApp(['/control']);

    await waitFor(() => {
      expect(screen.getByText(/Điều hòa trung tâm P101/i)).toBeInTheDocument();
    });

    const offButtons = screen.getAllByRole('button', { name: /Tắt \(OFF\)/i });
    await user.click(offButtons[0]);

    await waitFor(() => {
      expect(screen.getByText(/Theo dõi phản hồi lệnh/i)).toBeInTheDocument();
    });

    await waitFor(
      () => {
        expect(screen.getByText(/đã xác nhận \(ACK\)/i)).toBeInTheDocument();
      },
      { timeout: 3000 },
    );
  });

  it('Thống kê năng lượng: chạy job async với PARTIAL và hiển thị nhãn mô phỏng (TC07)', async () => {
    const user = userEvent.setup();
    renderApp(['/energy']);

    await waitFor(() => {
      expect(screen.getByText(/Báo cáo năng lượng mô phỏng cục bộ/i)).toBeInTheDocument();
    });

    await user.selectOptions(screen.getByLabelText(/Kịch bản chất lượng dữ liệu/i), 'partial');
    await user.click(screen.getByRole('button', { name: /Tạo báo cáo/i }));

    await waitFor(
      () => {
        expect(screen.getByTestId('energy-ecoclass')).toHaveTextContent('N/A');
        expect(screen.getByTestId('energy-saved')).toHaveTextContent('N/A');
      },
      { timeout: 3000 },
    );
    expect(screen.getByRole('button', { name: /Tải CSV \(Mô phỏng\)/i })).not.toBeDisabled();
  });

  it('Nhật ký hoạt động, Mô phỏng và Cài đặt vận hành đúng phạm vi contract (TC08)', async () => {
    const user = userEvent.setup();

    // Activity & Alerts
    const { unmount } = renderApp(['/activity']);
    await waitFor(() => {
      expect(screen.getByText(/Phòng P101 phát hiện có người/i)).toBeInTheDocument();
    });
    await user.click(screen.getByRole('tab', { name: /Cảnh báo & Lỗi/i }));
    await waitFor(() => {
      expect(screen.getByText(/Chỉ hiển thị WARNING \/ ERROR/i)).toBeInTheDocument();
    });
    unmount();

    // Simulation
    const sim = renderApp(['/simulation']);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Khởi chạy mô phỏng/i })).toBeInTheDocument();
    });
    expect(screen.getByText(/Mô phỏng giao diện cục bộ \(Mock Mode\)/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Khởi chạy mô phỏng/i }));
    await waitFor(
      () => {
        expect(screen.getByText(/Đã khởi chạy phiên/i)).toBeInTheDocument();
      },
      { timeout: 2000 },
    );
    sim.unmount();

    // Settings
    renderApp(['/settings']);
    await waitFor(() => {
      expect(screen.getByLabelText(/absenceGraceMinutes/i)).toHaveValue(5);
      expect(screen.getByLabelText(/defaultOverrideMinutes/i)).toHaveValue(30);
    });
    const graceInput = screen.getByLabelText(/absenceGraceMinutes/i);
    await user.clear(graceInput);
    await user.type(graceInput, '7');
    await user.click(screen.getByRole('button', { name: /Lưu cấu hình/i }));
    await waitFor(() => {
      expect(screen.getByText(/Đã lưu cấu hình vận hành/i)).toBeInTheDocument();
    });
  });
});

it('Dừng theo dõi khi job AWS còn chờ quá 60 giây và cho phép gửi lại', async () => {
  const { adapter, unmount } = renderApp(['/energy']);
  const submit = await screen.findByRole('button', { name: /Tạo báo cáo/i });
  const create = vi.spyOn(adapter, 'createEnergyReport').mockImplementation(async (query) => ({
    jobId: 'p09-delayed',
    status: 'PENDING',
    query,
    createdAt: new Date().toISOString(),
    correlationId: 'p09-wait',
    errorCode: null,
  }));
  const read = vi.spyOn(adapter, 'getEnergyReportJob').mockImplementation(() => create.mock.results[0].value);
  const result = vi.spyOn(adapter, 'getEnergyResult');
  vi.useFakeTimers();
  try {
    fireEvent.click(submit);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(screen.getByRole('status', { name: /Đang tổng hợp báo cáo năng lượng/i })).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(50_000); });
    expect(screen.getByText(/Đã dừng theo dõi sau 60 giây/i)).toBeInTheDocument();
    expect(submit).toBeEnabled();
    expect(create).toHaveBeenCalledOnce();
    expect(result).not.toHaveBeenCalled();
    const polls = read.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(read).toHaveBeenCalledTimes(polls);
  } finally {
    unmount();
    vi.useRealTimers();
  }
});

it.each([200, 404])('Khôi phục ID phiên AWS sau reload qua GET (%i)', async (status) => {
  const runId = 'p09-run-fixture';
  const scope = `DEMO:${runId}`;
  rememberSimulationRunId(runId);
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    switch (url.pathname) {
      case '/api/v1/auth/session':
        return Response.json({ username: 'admin-fixture', expiresAt: '2026-12-25T00:00:00Z', csrfToken: 'fixture', correlationId: 'session' });
      case '/api/v1/simulation/scenarios':
      case '/api/v1/classrooms':
        return Response.json({ items: [], nextCursor: null });
      case `/api/v1/simulation/runs/${runId}`:
        return status === 404
          ? Response.json({ code: 'NOT_FOUND', message: 'Không tìm thấy phiên.', correlationId: 'missing' }, { status })
          : Response.json({ runId, scope, scenarioId: 'normal', speed: 1, state: 'RUNNING', simulatedAt: null, correlationId: 'run', rooms: [] });
      case '/api/v1/dashboard':
        expect(url.searchParams.get('scope')).toBe(scope);
        return Response.json({ rooms: [] });
      default:
        throw new Error(`Tuyến fixture chưa hỗ trợ: ${url.pathname}`);
    }
  });
  const adapter = new AwsApiAdapter({ baseUrl: '/api/v1', fetchImpl });

  try {
    render(
      <MemoryRouter initialEntries={['/simulation']}>
        <ToastProvider>
          <AppProvider adapterOverride={adapter}>
            <App />
          </AppProvider>
        </ToastProvider>
      </MemoryRouter>,
    );

    if (status === 200) {
      expect(await screen.findByText(`Phiên ${runId}`)).toBeInTheDocument();
      expect(readSimulationRunId()).toBe(runId);
    } else {
      await waitFor(() => expect(readSimulationRunId()).toBeNull());
      expect(screen.queryByText(`Phiên ${runId}`)).toBeNull();
    }
    expect(fetchImpl).toHaveBeenCalledWith(
      `${window.location.origin}/api/v1/simulation/runs/${runId}`,
      expect.objectContaining({ method: 'GET', credentials: 'include' }),
    );
  } finally {
    rememberSimulationRunId(null);
  }
});
