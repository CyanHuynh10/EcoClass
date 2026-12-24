import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { RequireAuth } from './components/layout/RequireAuth';
import { ActivityPage } from './pages/ActivityPage';
import { ClassroomDetailPage } from './pages/ClassroomDetailPage';
import { ClassroomsPage } from './pages/ClassroomsPage';
import { ControlPage } from './pages/ControlPage';
import { DashboardPage } from './pages/DashboardPage';
import { DesignSystemPage } from './pages/DesignSystemPage';
import { EnergyPage } from './pages/EnergyPage';
import { LoginPage } from './pages/LoginPage';
import { SchedulesPage } from './pages/SchedulesPage';
import { SettingsPage } from './pages/SettingsPage';
import { SimulationPage } from './pages/SimulationPage';

export function App() {
  return (
    <ErrorBoundary>
      <Routes>
        {/* Tuyến đăng nhập công khai nằm ngoài AppShell */}
        <Route path="/login" element={<LoginPage />} />

        {/* Tuyến tham chiếu Design System mở sẵn cho kiểm tra trực quan */}
        <Route element={<AppShell />}>
          <Route path="/design-system" element={<DesignSystemPage />} />
        </Route>

        {/* Toàn bộ tuyến Sitemap nghiệp vụ được bảo vệ bởi Route Guard */}
        <Route element={<RequireAuth />}>
          <Route element={<AppShell />}>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/classrooms" element={<ClassroomsPage />} />
            <Route path="/classrooms/:roomId" element={<ClassroomDetailPage />} />
            <Route path="/schedules" element={<SchedulesPage />} />
            <Route path="/control" element={<ControlPage />} />
            <Route path="/energy" element={<EnergyPage />} />
            <Route path="/activity" element={<ActivityPage />} />
            <Route path="/simulation" element={<SimulationPage />} />
            <Route path="/settings" element={<SettingsPage />} />

            {/* Điều hướng an toàn về Dashboard nếu tuyến không tồn tại */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Route>
      </Routes>
    </ErrorBoundary>
  );
}

export default App;
