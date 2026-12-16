import React from 'react';
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes, useNavigate } from 'react-router-dom';
import { AuthProvider, defaultRouteForRole, useAuth } from './auth/AuthContext';
import LoginPage from './auth/LoginPage';
import ProtectedRoute from './auth/ProtectedRoute';
import RegisterPage from './auth/RegisterPage';
import StatusBadge from './components/StatusBadge';
import { ToastProvider, useToast } from './components/Toast';
import AdminPage from './pages/AdminPage';
import AppointmentsPage from './pages/AppointmentsPage';
import NotificationsPage from './pages/NotificationsPage';
import RecordsPage from './pages/RecordsPage';
import SlotsPage from './pages/SlotsPage';

function AppLayout() {
  const { user, role, logout } = useAuth();
  const { showSuccess } = useToast();
  const navigate = useNavigate();

  async function handleLogout() {
    await logout();
    showSuccess('Đã đăng xuất an toàn.');
    navigate('/login', { replace: true });
  }

  const adminLabel =
    role === 'ADMIN'
      ? 'Quản trị'
      : role === 'RECEPTIONIST'
        ? 'Bệnh nhân'
        : 'Hồ sơ & Mật khẩu';

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="brand-mark">H</span>
            <span>HealthHub</span>
          </div>

          <nav className="nav-links" aria-label="Điều hướng chính">
            <NavLink to="/slots" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              Khung giờ & Đặt lịch
            </NavLink>
            <NavLink to="/appointments" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              Lịch hẹn
            </NavLink>
            {role !== 'RECEPTIONIST' && (
              <NavLink to="/records" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                Hồ sơ khám
              </NavLink>
            )}
            {role === 'PATIENT' && (
              <NavLink to="/notifications" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                Thông báo
              </NavLink>
            )}
            <NavLink to="/admin" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              {adminLabel}
            </NavLink>
          </nav>

          <div className="user-box">
            <span className="user-email" title={user?.email}>
              {user?.email}
            </span>
            <StatusBadge status={role} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleLogout}>
              Đăng xuất
            </button>
          </div>
        </div>
      </header>

      <main className="main-container">
        <Outlet />
      </main>
    </div>
  );
}

function GuestOnly({ children }) {
  const { isAuthenticated, role } = useAuth();
  if (isAuthenticated) {
    return <Navigate to={defaultRouteForRole(role)} replace />;
  }
  return children;
}

function HomeRedirect() {
  const { isAuthenticated, role } = useAuth();
  return <Navigate to={isAuthenticated ? defaultRouteForRole(role) : '/login'} replace />;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route
              path="/login"
              element={
                <GuestOnly>
                  <LoginPage />
                </GuestOnly>
              }
            />
            <Route
              path="/register"
              element={
                <GuestOnly>
                  <RegisterPage />
                </GuestOnly>
              }
            />

            <Route
              element={
                <ProtectedRoute>
                  <AppLayout />
                </ProtectedRoute>
              }
            >
              <Route path="/slots" element={<SlotsPage />} />
              <Route path="/appointments" element={<AppointmentsPage />} />
              <Route
                path="/records"
                element={
                  <ProtectedRoute roles={['DOCTOR', 'PATIENT', 'ADMIN']}>
                    <RecordsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/notifications"
                element={
                  <ProtectedRoute roles={['PATIENT']}>
                    <NotificationsPage />
                  </ProtectedRoute>
                }
              />
              <Route path="/admin" element={<AdminPage />} />
            </Route>

            <Route path="/" element={<HomeRedirect />} />
            <Route path="*" element={<HomeRedirect />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  );
}
