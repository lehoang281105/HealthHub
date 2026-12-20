import React, { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api } from './api';
import { AuthProvider, defaultRouteForRole, ROLE_LABELS, useAuth } from './auth/AuthContext';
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

// Menu bên trái tách biệt rõ theo đúng nhiệm vụ của từng vai trò
const MENU_BY_ROLE = {
  PATIENT: [
    { to: '/book', icon: '📅', label: 'Đặt lịch khám' },
    { to: '/appointments', icon: '📋', label: 'Lịch hẹn của tôi' },
    { to: '/records', icon: '🩺', label: 'Hồ sơ bệnh án' },
    { to: '/notifications', icon: '🔔', label: 'Thông báo', badgeKey: 'unreadNotifications' },
    { to: '/account', icon: '👤', label: 'Tài khoản cá nhân' },
  ],
  RECEPTIONIST: [
    { to: '/appointments', icon: '📋', label: 'Tiếp nhận & Lịch hẹn', badgeKey: 'needsActionCount' },
    { to: '/book', icon: '➕', label: 'Đặt lịch hộ' },
    { to: '/patients', icon: '👥', label: 'Quản lý bệnh nhân' },
    { to: '/schedules', icon: '🕒', label: 'Xếp lịch bác sĩ' },
    { to: '/account', icon: '🔑', label: 'Đổi mật khẩu' },
  ],
  DOCTOR: [
    { to: '/appointments', icon: '🩺', label: 'Ca khám của tôi' },
    { to: '/records', icon: '📄', label: 'Hồ sơ bệnh án' },
    { to: '/leaves', icon: '🏖️', label: 'Báo nghỉ đột xuất' },
    { to: '/account', icon: '🔑', label: 'Đổi mật khẩu' },
  ],
  ADMIN: [
    { to: '/admin/catalog', icon: '🏥', label: 'Chuyên khoa & Bác sĩ' },
    { to: '/admin/accounts', icon: '🛡️', label: 'Tài khoản nhân viên' },
    { to: '/patients', icon: '👥', label: 'Danh sách bệnh nhân' },
    { to: '/schedules', icon: '🕒', label: 'Lịch làm việc & Nghỉ' },
    { to: '/appointments', icon: '📋', label: 'Toàn bộ lịch hẹn' },
    { to: '/audit', icon: '📜', label: 'Nhật ký truy cập' },
    { to: '/account', icon: '🔑', label: 'Đổi mật khẩu' },
  ],
};

function AppLayout() {
  const { user, role, logout } = useAuth();
  const { showSuccess } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [badges, setBadges] = useState({ unreadNotifications: 0, needsActionCount: 0 });
  const [displayName, setDisplayName] = useState('');

  useEffect(() => {
    let cancelled = false;
    setDisplayName('');

    if (role === 'DOCTOR' && user?.subjectId) {
      api
        .listDoctors()
        .then((res) => {
          if (cancelled) return;
          const doc = (res.data || []).find((d) => d.id === user.subjectId);
          if (doc?.name) setDisplayName(doc.name);
        })
        .catch(() => {});
    } else if (role === 'PATIENT') {
      api
        .getMyProfile()
        .then((res) => {
          if (cancelled) return;
          if (res.data?.fullName) setDisplayName(res.data.fullName);
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [role, user?.id, user?.subjectId]);

  const refreshBadges = useCallback(async () => {
    if (role === 'PATIENT') {
      try {
        const res = await api.listNotifications();
        const unread = (res.data || []).filter((n) => !n.read).length;
        setBadges((prev) => ({ ...prev, unreadNotifications: unread }));
      } catch {
        // Bỏ qua lỗi nền khi mới đăng nhập hoặc service tạm nghỉ
      }
    } else if (role === 'RECEPTIONIST') {
      try {
        const res = await api.listAppointments({ needsAction: 'true' });
        const count = (res.data || []).filter(
          (a) => a.needsAction && a.status !== 'CANCELLED' && a.status !== 'COMPLETED'
        ).length;
        setBadges((prev) => ({ ...prev, needsActionCount: count }));
      } catch {
        // Bỏ qua lỗi nền
      }
    }
  }, [role]);

  useEffect(() => {
    refreshBadges();
  }, [refreshBadges, location.pathname]);

  useEffect(() => {
    const handler = () => refreshBadges();
    window.addEventListener('healthhub:refresh-badges', handler);
    return () => window.removeEventListener('healthhub:refresh-badges', handler);
  }, [refreshBadges]);

  async function handleLogout() {
    await logout();
    showSuccess('Đã đăng xuất an toàn.');
    navigate('/login', { replace: true });
  }

  const menuItems = MENU_BY_ROLE[role] || [];
  const titleName = displayName || ROLE_LABELS[role] || role;
  const avatarLetter = (displayName || user?.email || role || 'U').trim().charAt(0).toUpperCase();

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Thanh điều hướng bên trái">
        <div className="sidebar-top">
          <div className="brand">
            <span className="brand-mark">H</span>
            <span>HealthHub</span>
          </div>
        </div>

        <div className="sidebar-user">
          <span className="sidebar-avatar">{avatarLetter}</span>
          <div className="sidebar-user-info">
            <div
              className="sidebar-role-title"
              title={titleName}
              style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block' }}
            >
              {titleName}
            </div>
            <div style={{ margin: '3px 0' }}>
              <StatusBadge status={role} />
            </div>
            <span className="user-email" title={user?.email}>
              {user?.email}
            </span>
          </div>
        </div>

        <div className="sidebar-section-label">Chức năng</div>

        <nav className="sidebar-nav">
          {menuItems.map((item) => {
            const count = item.badgeKey ? badges[item.badgeKey] || 0 : 0;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
              >
                <span className="sidebar-link-main">
                  <span className="sidebar-icon" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </span>
                {count > 0 && <span className="sidebar-count">{count}</span>}
              </NavLink>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className="btn btn-secondary"
            style={{ width: '100%' }}
            onClick={handleLogout}
          >
            Đăng xuất
          </button>
        </div>
      </aside>

      <div className="main-area">
        <main className="main-container">
          <Outlet />
        </main>
      </div>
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
              {/* Đặt lịch (Bệnh nhân tự đặt / Lễ tân đặt hộ) */}
              <Route
                path="/book"
                element={
                  <ProtectedRoute roles={['PATIENT', 'RECEPTIONIST']}>
                    <SlotsPage mode="book" />
                  </ProtectedRoute>
                }
              />

              {/* Lịch hẹn theo từng vai trò */}
              <Route path="/appointments" element={<AppointmentsPage />} />

              {/* Hồ sơ bệnh án (Bác sĩ & Bệnh nhân; Lễ tân bị chặn BR09) */}
              <Route
                path="/records"
                element={
                  <ProtectedRoute roles={['DOCTOR', 'PATIENT']}>
                    <RecordsPage mode="records" />
                  </ProtectedRoute>
                }
              />

              {/* Nhật ký truy cập hồ sơ (chỉ ADMIN — BR10) */}
              <Route
                path="/audit"
                element={
                  <ProtectedRoute roles={['ADMIN']}>
                    <RecordsPage mode="audit" />
                  </ProtectedRoute>
                }
              />

              {/* Thông báo (Bệnh nhân) */}
              <Route
                path="/notifications"
                element={
                  <ProtectedRoute roles={['PATIENT']}>
                    <NotificationsPage />
                  </ProtectedRoute>
                }
              />

              {/* Quản lý bệnh nhân (Lễ tân & Admin) */}
              <Route
                path="/patients"
                element={
                  <ProtectedRoute roles={['RECEPTIONIST', 'ADMIN']}>
                    <AdminPage section="patients" />
                  </ProtectedRoute>
                }
              />

              {/* Xếp lịch làm việc bác sĩ (Lễ tân & Admin) */}
              <Route
                path="/schedules"
                element={
                  <ProtectedRoute roles={['RECEPTIONIST', 'ADMIN']}>
                    <SlotsPage mode="schedule" />
                  </ProtectedRoute>
                }
              />

              {/* Báo nghỉ đột xuất (Bác sĩ) */}
              <Route
                path="/leaves"
                element={
                  <ProtectedRoute roles={['DOCTOR']}>
                    <SlotsPage mode="leave" />
                  </ProtectedRoute>
                }
              />

              {/* Quản trị hệ thống (ADMIN) */}
              <Route
                path="/admin/catalog"
                element={
                  <ProtectedRoute roles={['ADMIN']}>
                    <AdminPage section="catalog" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin/accounts"
                element={
                  <ProtectedRoute roles={['ADMIN']}>
                    <AdminPage section="accounts" />
                  </ProtectedRoute>
                }
              />

              {/* Hồ sơ cá nhân / Đổi mật khẩu */}
              <Route path="/account" element={<AdminPage section="account" />} />

              {/* Tương thích đường dẫn cũ */}
              <Route path="/slots" element={<HomeRedirect />} />
              <Route path="/admin" element={<HomeRedirect />} />
            </Route>

            <Route path="/" element={<HomeRedirect />} />
            <Route path="*" element={<HomeRedirect />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  );
}
