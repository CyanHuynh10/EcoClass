import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { App } from '../App';
import { ToastProvider } from '../components/ui';
import { AppProvider } from '../context/AppProvider';
import { MockApiAdapter } from '../services';

function renderApp(initialEntries: string[] = ['/']) {
  const adapter = new MockApiAdapter({ latencyMs: 0 });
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

describe('Phase 07 UI Foundation — Shell, Dashboard & Design System', () => {
  it('hiển thị AppShell, sidebar thu gọn và điều hướng tới route giữ chỗ Phase 08 (TC04)', async () => {
    const user = userEvent.setup();
    renderApp(['/']);

    await waitFor(() => {
      expect(screen.getByTestId('kpi-baseline')).toHaveTextContent('21.40 kWh');
    });

    // Thu gọn rồi mở rộng sidebar
    const collapseBtn = screen.getByRole('button', { name: 'Thu gọn thanh điều hướng' });
    expect(collapseBtn).toHaveAttribute('aria-expanded', 'true');
    await user.click(collapseBtn);

    const expandBtn = screen.getByRole('button', { name: 'Mở rộng thanh điều hướng' });
    expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
    await user.click(expandBtn);

    // Chuyển sang trang Phòng học (giữ chỗ Phase 08)
    await user.click(screen.getByRole('link', { name: /Phòng học/i }));
    expect(
      screen.getByText(/Hạ tầng tuyến đường Phase 07 — Chờ phê duyệt trước khi triển khai Phase 08/i),
    ).toBeInTheDocument();
  });

  it('hiển thị Dashboard Mock Mode đủ KPI, scope OPERATING/DEMO, null/N/A, negative và các trạng thái UI (TC05, TC06)', async () => {
    const user = userEvent.setup();
    renderApp(['/']);

    // Trạng thái mặc định COMPLETE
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

    // Kịch bản PARTIAL: null phải hiển thị N/A, không hiển thị 0 kWh
    await user.selectOptions(scenarioSelect, 'operating_partial');
    await waitFor(() => {
      expect(screen.getByTestId('kpi-ecoclass')).toHaveTextContent('N/A');
      expect(screen.getByTestId('kpi-saved')).toHaveTextContent('N/A');
      expect(screen.getByTestId('kpi-saving-rate')).toHaveTextContent('N/A');
      expect(screen.getByTestId('kpi-coverage')).toHaveTextContent('Phủ 66.7%');
    });
    expect(screen.getAllByText('Mất kết nối').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Quá hạn (Timeout)')).toBeInTheDocument();

    // Kịch bản UNKNOWN: Baseline > 0 từ lịch/snapshot, EcoClass N/A, coverage 0%
    await user.selectOptions(scenarioSelect, 'operating_unknown');
    await waitFor(() => {
      expect(screen.getByTestId('kpi-baseline')).toHaveTextContent('12.80 kWh');
      expect(screen.getByTestId('kpi-ecoclass')).toHaveTextContent('N/A');
      expect(screen.getByTestId('kpi-coverage')).toHaveTextContent('Phủ 0.0%');
    });

    // Kịch bản tiêu thụ vượt Baseline: giữ dấu âm
    await user.selectOptions(scenarioSelect, 'operating_negative');
    await waitFor(() => {
      expect(screen.getByTestId('kpi-saved')).toHaveTextContent('-1.60 kWh');
      expect(screen.getByTestId('kpi-saving-rate')).toHaveTextContent('-15.2%');
    });

    // Kịch bản Baseline = 0: savingRate là N/A
    await user.selectOptions(scenarioSelect, 'operating_zero_baseline');
    await waitFor(() => {
      expect(screen.getByTestId('kpi-baseline')).toHaveTextContent('0.00 kWh');
      expect(screen.getByTestId('kpi-saving-rate')).toHaveTextContent('N/A');
    });

    // Kịch bản Empty
    await user.selectOptions(scenarioSelect, 'operating_empty');
    await waitFor(() => {
      expect(screen.getByText(/Chưa có phòng học trong phạm vi này/i)).toBeInTheDocument();
    });

    // Kịch bản Error
    await user.selectOptions(scenarioSelect, 'operating_error');
    await waitFor(() => {
      expect(screen.getByText(/Không thể tải dữ liệu Dashboard/i)).toBeInTheDocument();
      expect(screen.getByText(/UPSTREAM_UNAVAILABLE/i)).toBeInTheDocument();
      expect(screen.getByText(/mock-corr-err-503-p07/i)).toBeInTheDocument();
    });

    // Nút xem Loading Skeleton
    await user.click(screen.getByRole('button', { name: /Xem trạng thái Loading/i }));
    expect(screen.getByRole('status', { name: /Đang tải dữ liệu tổng quan/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Thoát xem Loading/i }));

    // Chuyển Scope sang DEMO:run-demo-01 (tách biệt khỏi OPERATING)
    const scopeSelect = screen.getByLabelText(/Phạm vi dữ liệu/i);
    await user.selectOptions(scopeSelect, 'DEMO:run-demo-01');
    await waitFor(() => {
      expect(screen.getByTestId('kpi-baseline')).toHaveTextContent('9.60 kWh');
      expect(screen.getByTestId('kpi-ecoclass')).toHaveTextContent('5.40 kWh');
      expect(screen.getByTestId('kpi-saved')).toHaveTextContent('+4.20 kWh');
      expect(screen.getByText(/DEMO-A1/i)).toBeInTheDocument();
    });
  });

  it('hiển thị đầy đủ Design System, bảng màu 6 hex, logo đề xuất, thông tin font và dialog/toast (TC03)', async () => {
    const user = userEvent.setup();
    renderApp(['/design-system']);

    expect(screen.getByText(/1\. Đề xuất Logo nguyên gốc/i)).toBeInTheDocument();
    for (const hex of ['#18382E', '#A5E8C5', '#FFFFFF', '#F3F5F4', '#DCE7E0', '#141A17']) {
      expect(screen.getByText(hex)).toBeInTheDocument();
    }
    expect(screen.getByText(/Ghi nhận minh bạch về tệp Font Assets/i)).toBeInTheDocument();

    // Tương tác Toast
    await user.click(screen.getByRole('button', { name: /Thử Toast Thành công/i }));
    expect(screen.getByText(/Thông báo Toast thành công/i)).toBeInTheDocument();

    // Tương tác Confirmation Dialog
    await user.click(screen.getByRole('button', { name: /Mở Hộp thoại xác nhận/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('định tuyến /login là trang giữ chỗ trung thực Phase 08', () => {
    renderApp(['/login']);
    expect(screen.getByText(/Chưa triển khai biểu mẫu đăng nhập ở Phase 07/i)).toBeInTheDocument();
  });
});
