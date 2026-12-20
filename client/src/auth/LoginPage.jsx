import React, { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import { HealthIcon, LockIcon, Mail01Icon } from '@hugeicons/core-free-icons';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { sweepFrom, sweepPage } from '@/components/liquid-glass/glass-sweep';
import FormField from '../components/FormField';
import { useToast } from '../components/Toast';
import { defaultRouteForRole, ROLE_LABELS, useAuth } from './AuthContext';

const DEMO_ACCOUNTS = [
  { label: 'Bệnh nhân — Hoàng Minh Tuấn', email: 'patient1@healthhub.vn', password: 'Patient1234' },
  { label: 'Lễ tân — Phạm Thu Hà', email: 'receptionist@healthhub.vn', password: 'Recep1234' },
  { label: 'BS. Nguyễn Văn An (Nội khoa)', email: 'doctor1@healthhub.vn', password: 'Doctor1234' },
  { label: 'Quản trị viên (Admin)', email: 'admin@healthhub.vn', password: 'Admin1234' },
];

const TEAL_SWEEP = ['#0f766e', '#14b8a6', '#38bdf8', '#ccfbf1'];

const GRID_COLS = 15;
const GRID_ROWS = 9;
const gridFade = (col, row) => {
  const dist = Math.hypot((col - (GRID_COLS - 1) / 2) / (GRID_COLS / 2), (row - (GRID_ROWS - 1) / 2) / (GRID_ROWS / 2));
  return Math.min(1, Math.max(0, (1 - dist) / 0.5));
};

export default function LoginPage() {
  const { login } = useAuth();
  const { showSuccess, showError } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState(location.state?.email || '');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [alert, setAlert] = useState(null);

  const formRef = useRef(null);
  const submitBtnRef = useRef(null);

  async function handleSubmit(e) {
    e.preventDefault();
    if (formRef.current && !formRef.current.reportValidity()) return;
    if (loading) return;

    setAlert(null);
    setLoading(true);

    let pendingSession = null;
    const work = login(email.trim(), password, { deferCommit: true }).then((res) => {
      pendingSession = res;
      return res;
    });

    const change = () => {
      if (!pendingSession) return;
      const { account, commit } = pendingSession;
      pendingSession = null;
      const roleTitle = ROLE_LABELS[account.role] || account.role;
      flushSync(() => {
        commit();
        navigate(defaultRouteForRole(account.role), { replace: true });
      });
      showSuccess(`Xin chào ${account.email} (${roleTitle})`, 'Đăng nhập thành công');
    };

    const handleErr = (err) => {
      setLoading(false);
      if (err?.code === 'ACCOUNT_NOT_READY') {
        setAlert({
          tone: 'warn',
          title: 'Tài khoản đang hoàn tất hồ sơ (ACCOUNT_NOT_READY)',
          text: 'Hồ sơ bệnh nhân đang được hệ thống đối soát ở chế độ nền (PENDING_PROFILE). Vui lòng đợi vài giây rồi thử đăng nhập lại.',
        });
      } else {
        setAlert({
          tone: 'danger',
          title: `${err?.code || 'LOGIN_FAILED'} (HTTP ${err?.status || 0})`,
          text: err?.message || 'Đăng nhập không thành công.',
        });
      }
      showError(err, 'Đăng nhập thất bại');
    };

    const btnEl = submitBtnRef.current;
    const startedSweep =
      btnEl &&
      sweepPage({
        ...sweepFrom(btnEl, 'center'),
        colors: TEAL_SWEEP,
        work,
        change,
      });

    if (startedSweep) {
      work.catch(handleErr);
    } else {
      work.then(change, handleErr);
    }
  }

  function fillDemo(acc) {
    setAlert(null);
    setEmail(acc.email);
    setPassword(acc.password);
  }

  return (
    <div className="clinical-mesh-bg relative isolate flex min-h-dvh items-center justify-center overflow-hidden px-4 py-8">
      {/* Subtle architectural grid backdrop */}
      <div
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-1/2 -z-10 grid -translate-x-1/2 -translate-y-1/2 grid-cols-[repeat(15,44px)]"
      >
        {Array.from({ length: GRID_COLS * GRID_ROWS }, (_, i) => (
          <span
            key={i}
            className="relative size-11"
            style={{ opacity: gridFade(i % GRID_COLS, Math.floor(i / GRID_COLS)) * 0.6 }}
          >
            <span className="absolute inset-x-0 top-0 h-px bg-teal-900/12" />
            <span className="absolute inset-y-0 left-0 w-px bg-teal-900/12" />
          </span>
        ))}
      </div>

      {/* Single clean centered card matching reference layout */}
      <div className="w-full max-w-[460px] rounded-[24px] border border-white/90 bg-white/96 p-7 shadow-[0_18px_50px_-24px_rgba(15,23,42,0.2)]">
        <div className="mb-6 text-center">
          <div className="mb-3 flex items-center justify-center gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white shadow-sm">
              <HugeiconsIcon icon={HealthIcon} size={20} strokeWidth={2} />
            </span>
            <span className="text-[19px] font-extrabold tracking-tight text-teal-700">
              HealthHub Clinic
            </span>
          </div>
          <h1 className="m-0 text-[23px] font-extrabold tracking-tight text-slate-900">
            Đăng nhập hệ thống
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Hệ thống đặt lịch khám và quản lý hồ sơ y tế
          </p>
        </div>

        {alert && (
          <div className={`banner banner-${alert.tone}`}>
            <strong>{alert.title}</strong>
            <div className="mt-1">{alert.text}</div>
          </div>
        )}

        <form ref={formRef} onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          <FormField
            label="Email"
            name="email"
            type="email"
            size="md"
            value={email}
            onChange={setEmail}
            placeholder="benhnhan@healthhub.vn"
            start={<HugeiconsIcon icon={Mail01Icon} />}
            autoComplete="email"
            required
          />
          <FormField
            label="Mật khẩu"
            name="password"
            type="password"
            size="md"
            value={password}
            onChange={setPassword}
            placeholder="Nhập mật khẩu"
            start={<HugeiconsIcon icon={LockIcon} />}
            autoComplete="current-password"
            required
          />

          <div ref={submitBtnRef} className="mt-1">
            <GlassButton
              type="submit"
              size="lg"
              material="tinted"
              className="w-full bg-teal-700 text-white"
              disabled={loading}
            >
              {loading ? 'Đang đăng nhập...' : 'Đăng nhập'}
            </GlassButton>
          </div>
        </form>

        <div className="mt-5 rounded-2xl border border-dashed border-slate-200 bg-slate-50/85 p-3.5">
          <div className="mb-2.5 text-xs font-semibold text-slate-500">
            Điền nhanh tài khoản mẫu (sau khi chạy seed):
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                onClick={() => fillDemo(acc)}
                className="cursor-pointer rounded-xl border border-slate-200/90 bg-white px-3 py-2.5 text-left transition-colors hover:border-teal-500 hover:bg-teal-50/50"
              >
                <strong className="block text-[12.5px] leading-snug font-semibold text-slate-900">
                  {acc.label}
                </strong>
                <span className="mt-0.5 block truncate text-[11px] text-slate-500">{acc.email}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5 text-center text-sm text-slate-500">
          Bệnh nhân mới chưa có tài khoản?{' '}
          <Link to="/register" className="font-semibold text-teal-700 hover:underline">
            Đăng ký ngay
          </Link>
        </div>
      </div>
    </div>
  );
}
