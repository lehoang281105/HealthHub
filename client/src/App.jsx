import React, { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Calendar03Icon,
  CalendarRemove01Icon,
  Clock01Icon,
  FileSearchIcon,
  HealthIcon,
  Hospital01Icon,
  Key01Icon,
  Logout01Icon,
  MedicalFileIcon,
  Notification01Icon,
  PlusSignCircleIcon,
  Shield01Icon,
  Stethoscope02Icon,
  Task01Icon,
  UserCircleIcon,
  UserGroupIcon,
} from '@hugeicons/core-free-icons';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { FROSTED_WHITE_OPTICS, WhiteGlassButton } from './components/FrostedControls';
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

// Menu bên trái tách biệt rõ theo đúng nhiệm vụ của từng vai trò (sử dụng Hugeicons đồng nhất)
const MENU_BY_ROLE = {
  PATIENT: [
    { to: '/book', icon: Calendar03Icon, label: 'Đặt lịch khám' },
    { to: '/appointments', icon: Task01Icon, label: 'Lịch hẹn của tôi' },
    { to: '/records', icon: Stethoscope02Icon, label: 'Hồ sơ bệnh án' },
    { to: '/notifications', icon: Notification01Icon, label: 'Thông báo', badgeKey: 'unreadNotifications' },
    { to: '/account', icon: UserCircleIcon, label: 'Tài khoản cá nhân' },
  ],
  RECEPTIONIST: [
    { to: '/appointments', icon: Task01Icon, label: 'Tiếp nhận & Lịch hẹn', badgeKey: 'needsActionCount' },
    { to: '/book', icon: PlusSignCircleIcon, label: 'Đặt lịch hộ' },
    { to: '/patients', icon: UserGroupIcon, label: 'Quản lý bệnh nhân' },
    { to: '/schedules', icon: Clock01Icon, label: 'Xếp lịch bác sĩ' },
    { to: '/account', icon: Key01Icon, label: 'Đổi mật khẩu' },
  ],
  DOCTOR: [
    { to: '/appointments', icon: Stethoscope02Icon, label: 'Ca khám của tôi' },
    { to: '/records', icon: MedicalFileIcon, label: 'Hồ sơ bệnh án' },
    { to: '/leaves', icon: CalendarRemove01Icon, label: 'Báo nghỉ đột xuất' },
    { to: '/account', icon: Key01Icon, label: 'Đổi mật khẩu' },
  ],
  ADMIN: [
    { to: '/admin/catalog', icon: Hospital01Icon, label: 'Chuyên khoa & Bác sĩ' },
    { to: '/admin/accounts', icon: Shield01Icon, label: 'Tài khoản nhân viên' },
    { to: '/patients', icon: UserGroupIcon, label: 'Danh sách bệnh nhân' },
    { to: '/schedules', icon: Clock01Icon, label: 'Lịch làm việc & Nghỉ' },
    { to: '/appointments', icon: Task01Icon, label: 'Toàn bộ lịch hẹn' },
    { to: '/audit', icon: FileSearchIcon, label: 'Nhật ký truy cập' },
    { to: '/account', icon: Key01Icon, label: 'Đổi mật khẩu' },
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
        .catch(() => { });
    } else if (role === 'PATIENT') {
      api
        .getMyProfile()
        .then((res) => {
          if (cancelled) return;
          if (res.data?.fullName) setDisplayName(res.data.fullName);
        })
        .catch(() => { });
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
        <div className="border-b border-slate-200/80 px-4 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-teal-600 to-sky-600 text-white shadow-sm">
              <HugeiconsIcon icon={HealthIcon} size={20} strokeWidth={2} />
            </span>
            <div className="min-w-0">
              <div className="truncate font-bold text-[17px] leading-tight tracking-tight text-slate-900">
                HealthHub
              </div>
              <div className="truncate text-[11.5px] font-medium text-slate-500">
                Đặt lịch &amp; Hồ sơ y tế
              </div>
            </div>
          </div>
        </div>

        <GlassCard
          tint={0.95}
          blur={3.5}
          optics={{ ...FROSTED_WHITE_OPTICS, shadow: 0.35, shadowSoftness: 0.65, shadowOffset: 0.3 }}
          className="mx-3 mt-3 mb-2 flex items-center gap-3 rounded-[20px] p-3"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-teal-100 text-sm font-bold text-teal-800">
            {avatarLetter}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-bold text-slate-900" title={titleName}>
              {titleName}
            </div>
            <div className="my-1">
              <StatusBadge status={role} />
            </div>
            <span className="block truncate text-[11.5px] text-slate-500" title={user?.email}>
              {user?.email}
            </span>
          </div>
        </GlassCard>

        <div className="px-5 pt-3 pb-1.5 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
          Chức năng
        </div>

        <nav className="sidebar-nav">
          {menuItems.map((item) => {
            const count = item.badgeKey ? badges[item.badgeKey] || 0 : 0;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <HugeiconsIcon icon={item.icon} size={18} strokeWidth={1.8} className="shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {count > 0 && <span className="sidebar-count">{count}</span>}
              </NavLink>
            );
          })}
        </nav>

        <div className="mt-auto border-t border-slate-200/80 p-3">
          <WhiteGlassButton
            type="button"
            size="md"
            icon={<HugeiconsIcon icon={Logout01Icon} />}
            iconPosition="start"
            className="w-full text-slate-800"
            onClick={handleLogout}
          >
            Đăng xuất
          </WhiteGlassButton>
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
