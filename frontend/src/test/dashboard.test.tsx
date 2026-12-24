import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { App } from '../App';
import { ToastProvider } from '../components/ui';
import { AppProvider } from '../context/AppProvider';
import { MockApiAdapter } from '../services';

function renderApp(initialEntries: string[] = ['/'], authenticated = true) {
  const adapter = new MockApiAdapter({
    latencyMs: 0,
    requireAuth: true,
    initialAuthenticated: authenticated,
  });
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <ToastProvider>
        <AppProvider adapterOverride={adapter}>
          <App />
        </AppProvider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('Phase 07/08 — Shell, Dashboard & Design System Parity (TC02, TC04)', () => {
  it('hiển thị AppShell, sidebar thu gọn và điều hướng tới trang Phòng học thực tế', async () => {
    const user = userEvent.setup();
    renderApp(['/']);

    await waitFor(() => {
      expect(screen.getByTestId('kpi-baseline')).toHaveTextContent('21.40 kWh');
    });

    const collapseBtn = screen.getByRole('button', { name: 'Thu gọn thanh điều hướng' });
    expect(collapseBtn).toHaveAttribute('aria-expanded', 'true');
    await user.click(collapseBtn);

    const expandBtn = screen.getByRole('button', { name: 'Mở rộng thanh điều hướng' });
    expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
    await user.click(expandBtn);

    await user.click(screen.getByRole('link', { name: /Phòng học/i }));
    await waitFor(() => {
      expect(screen.getByText(/P101 — Giảng đường A1/i)).toBeInTheDocument();
    });
  });

  it('hiển thị Dashboard Mock Mode đủ KPI, scope OPERATING/DEMO, null/N/A, negative và các trạng thái UI', async () => {
    const user = userEvent.setup();
    renderApp(['/']);

    await waitFor(() => {
      expect(screen.getByTestId('kpi-baseline')).toHaveTextContent('21.40 kWh');
      expect(screen.getByTestId('kpi-ecoclass')).toHaveTextContent('13.85 kWh');
      expect(screen.getByTestId('kpi-saved')).toHaveTextContent('+7.55 kWh');
      expect(screen.getByTestId('kpi-saving-rate')).toHaveTextContent('35.3%');
      expect(screen.getByTestId('kpi-coverage')).toHaveTextContent('Phủ 100.0%');
    });
    expect(screen.getByText(/Chế độ Mock Mode:/i)).toBeInTheDocument();
    expect(screen.getByText(/không phải đồng hồ đo vật lý/i)).toBeInTheDocument();

    const scenarioSelect = screen.getByLabelText(/Kịch bản Fixture/i);

    await user.selectOptions(scenarioSelect, 'operating_partial');
    await waitFor(() => {
      expect(screen.getByTestId('kpi-ecoclass')).toHaveTextContent('N/A');
      expect(screen.getByTestId('kpi-saved')).toHaveTextContent('N/A');
      expect(screen.getByTestId('kpi-saving-rate')).toHaveTextContent('N/A');
      expect(screen.getByTestId('kpi-coverage')).toHaveTextContent('Phủ 66.7%');
    });
    expect(screen.getAllByText('Mất kết nối').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Quá hạn (Timeout)')).toBeInTheDocument();

    await user.selectOptions(scenarioSelect, 'operating_unknown');
    await waitFor(() => {
      expect(screen.getByTestId('kpi-baseline')).toHaveTextContent('12.80 kWh');
      expect(screen.getByTestId('kpi-ecoclass')).toHaveTextContent('N/A');
      expect(screen.getByTestId('kpi-coverage')).toHaveTextContent('Phủ 0.0%');
    });

    await user.selectOptions(scenarioSelect, 'operating_negative');
    await waitFor(() => {
      expect(screen.getByTestId('kpi-saved')).toHaveTextContent('-1.60 kWh');
      expect(screen.getByTestId('kpi-saving-rate')).toHaveTextContent('-15.2%');
    });

    await user.selectOptions(scenarioSelect, 'operating_zero_baseline');
    await waitFor(() => {
      expect(screen.getByTestId('kpi-baseline')).toHaveTextContent('0.00 kWh');
      expect(screen.getByTestId('kpi-saving-rate')).toHaveTextContent('N/A');
    });

    await user.selectOptions(scenarioSelect, 'operating_empty');
    await waitFor(() => {
      expect(screen.getByText(/Chưa có phòng học trong phạm vi này/i)).toBeInTheDocument();
    });

    await user.selectOptions(scenarioSelect, 'operating_error');
    await waitFor(() => {
      expect(screen.getByText(/Không thể tải dữ liệu Dashboard/i)).toBeInTheDocument();
      expect(screen.getByText(/UPSTREAM_UNAVAILABLE/i)).toBeInTheDocument();
      expect(screen.getByText(/mock-corr-err-503-p07/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Xem trạng thái Loading/i }));
    expect(screen.getByRole('status', { name: /Đang tải dữ liệu tổng quan/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Thoát xem Loading/i }));

    const scopeSelect = screen.getByLabelText(/Phạm vi dữ liệu/i);
    await user.selectOptions(scopeSelect, 'DEMO:run-demo-01');
    await waitFor(() => {
      expect(screen.getByTestId('kpi-baseline')).toHaveTextContent('9.60 kWh');
      expect(screen.getByTestId('kpi-ecoclass')).toHaveTextContent('5.40 kWh');
      expect(screen.getByTestId('kpi-saved')).toHaveTextContent('+4.20 kWh');
      expect(screen.getByText(/DEMO-A1/i)).toBeInTheDocument();
    });
  });

  it('hiển thị đầy đủ Design System, bảng màu 6 hex, logo đề xuất, thông tin font và dialog/toast', async () => {
    const user = userEvent.setup();
    renderApp(['/design-system'], false);

    expect(screen.getByText(/1\. Đề xuất Logo nguyên gốc/i)).toBeInTheDocument();
    for (const hex of ['#18382E', '#A5E8C5', '#FFFFFF', '#F3F5F4', '#DCE7E0', '#141A17']) {
      expect(screen.getByText(hex)).toBeInTheDocument();
    }
    expect(screen.getByText(/Ghi nhận minh bạch về tệp Font Assets/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Thử Toast Thành công/i }));
    expect(screen.getByText(/Thông báo Toast thành công/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Mở Hộp thoại xác nhận/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
