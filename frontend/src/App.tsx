import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { DashboardPage } from './pages/DashboardPage';
import { DesignSystemPage } from './pages/DesignSystemPage';
import { LoginPlaceholderPage } from './pages/LoginPlaceholderPage';
import { PlaceholderPage } from './pages/PlaceholderPage';

export function App() {
  return (
    <Routes>
      {/* Tuyến đăng nhập nằm ngoài AppShell — chỉ giữ chỗ trung thực ở Phase 07 */}
      <Route path="/login" element={<LoginPlaceholderPage />} />

      {/* Các tuyến trong AppShell khớp Sitemap info.md mục 5 */}
      <Route element={<AppShell />}>
        <Route path="/" element={<DashboardPage />} />

        <Route
          path="/classrooms"
          element={
            <PlaceholderPage
              routePath="/classrooms"
              screenName="Quản lý phòng học"
              plannedScope="Hiển thị danh sách phòng học, tạo/sửa/ngừng sử dụng phòng học theo cơ chế expectedRevision và dẫn tới trang chi tiết phòng."
              contractEndpoints={[
                'GET /api/v1/classrooms',
                'POST /api/v1/classrooms',
                'PUT /api/v1/classrooms/{roomId}',
                'DELETE /api/v1/classrooms/{roomId}',
              ]}
            />
          }
        />

        <Route
          path="/classrooms/:roomId"
          element={
            <PlaceholderPage
              routePath="/classrooms/:roomId"
              screenName="Chi tiết phòng học, thiết bị và lịch"
              plannedScope="Quản lý chi tiết phòng học, danh sách thiết bị kèm công suất định mức (W), trạng thái kết nối và lịch học của riêng phòng."
              contractEndpoints={[
                'GET /api/v1/classrooms/{roomId}',
                'GET /api/v1/classrooms/{roomId}/status',
                'GET/POST/PUT/DELETE /api/v1/classrooms/{roomId}/devices',
              ]}
            />
          }
        />

        <Route
          path="/schedules"
          element={
            <PlaceholderPage
              routePath="/schedules"
              screenName="Quản lý lịch học"
              plannedScope="Quản lý lịch học một lần và lặp hằng tuần theo Asia/Ho_Chi_Minh, hiển thị thông báo rõ khi API trả về 409 SCHEDULE_OVERLAP."
              contractEndpoints={[
                'GET /api/v1/schedules',
                'POST /api/v1/classrooms/{roomId}/schedules',
                'PUT/DELETE /api/v1/classrooms/{roomId}/schedules/{scheduleId}',
              ]}
            />
          }
        />

        <Route
          path="/control"
          element={
            <PlaceholderPage
              routePath="/control"
              screenName="Điều khiển thiết bị"
              plannedScope="Thực hiện điều khiển thủ công theo phòng hoặc thiết bị có thời hạn (5–120 phút, mặc định 30 phút), hủy override và polling trạng thái ACK."
              contractEndpoints={[
                'POST /api/v1/control/rooms/{roomId}/overrides',
                'POST /api/v1/control/rooms/{roomId}/override-cancellations',
                'POST /api/v1/control/rooms/{roomId}/devices/{deviceId}/overrides',
                'GET /api/v1/control/commands/{commandId}',
              ]}
            />
          }
        />

        <Route
          path="/energy"
          element={
            <PlaceholderPage
              routePath="/energy"
              screenName="Thống kê năng lượng"
              plannedScope="Tạo báo cáo bất đồng bộ theo ngày/tuần/tháng (tối đa 90 ngày), theo dõi tiến trình job, xem bảng/biểu đồ so sánh và tải CSV từ cùng bộ kết quả."
              contractEndpoints={[
                'POST /api/v1/energy/reports',
                'GET /api/v1/energy/reports/{jobId}',
                'GET /api/v1/energy/reports/{jobId}/result',
                'GET /api/v1/energy/reports/{jobId}/csv',
              ]}
            />
          }
        />

        <Route
          path="/activity"
          element={
            <PlaceholderPage
              routePath="/activity"
              screenName="Nhật ký hoạt động và cảnh báo"
              plannedScope="Tìm kiếm, lọc nhật ký hệ thống theo phạm vi/phòng/loại sự kiện và xem danh sách cảnh báo WARNING/ERROR với phân trang cursor."
              contractEndpoints={[
                'GET /api/v1/activity',
                'GET /api/v1/activity/alerts',
              ]}
            />
          }
        />

        <Route
          path="/simulation"
          element={
            <PlaceholderPage
              routePath="/simulation"
              screenName="Mô phỏng kịch bản"
              plannedScope="Chọn kịch bản Normal/Absence/Offline, khởi chạy tốc độ 1x/10x trong scope DEMO:<runId> độc lập, điều chỉnh hiện diện và dừng phiên."
              contractEndpoints={[
                'GET /api/v1/simulation/scenarios',
                'POST /api/v1/simulation/runs',
                'GET /api/v1/simulation/runs/{runId}',
                'PUT /api/v1/simulation/runs/{runId}/presence',
                'POST /api/v1/simulation/runs/{runId}/stop',
              ]}
            />
          }
        />

        <Route
          path="/settings"
          element={
            <PlaceholderPage
              routePath="/settings"
              screenName="Cài đặt thông số vận hành"
              plannedScope="Hiển thị toàn bộ thông số cấu hình hệ thống và cho phép cập nhật các trường được phép (absenceGraceMinutes, defaultOverrideMinutes) kèm expectedRevision."
              contractEndpoints={[
                'GET /api/v1/settings',
                'PATCH /api/v1/settings',
              ]}
            />
          }
        />

        {/* Màn hình duyệt Design System riêng cho Phase 07 */}
        <Route path="/design-system" element={<DesignSystemPage />} />

        {/* Điều hướng an toàn về Dashboard nếu tuyến không tồn tại */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
export default App;
