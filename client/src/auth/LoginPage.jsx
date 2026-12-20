import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import FormField from '../components/FormField';
import { useToast } from '../components/Toast';
import { defaultRouteForRole, ROLE_LABELS, useAuth } from './AuthContext';

const DEMO_ACCOUNTS = [
  { label: 'Bệnh nhân — Hoàng Minh Tuấn', email: 'patient1@healthhub.vn', password: 'Patient1234' },
  { label: 'Lễ tân — Phạm Thu Hà', email: 'receptionist@healthhub.vn', password: 'Recep1234' },
  { label: 'BS. Nguyễn Văn An (Nội khoa)', email: 'doctor1@healthhub.vn', password: 'Doctor1234' },
  { label: 'Quản trị viên (Admin)', email: 'admin@healthhub.vn', password: 'Admin1234' },
];

export default function LoginPage() {
  const { login } = useAuth();
  const { showSuccess, showError } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState(location.state?.email || '');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [alert, setAlert] = useState(null);

  async function handleSubmit(e) {
    e.preventDefault();
    setAlert(null);
    setLoading(true);
    try {
      const account = await login(email.trim(), password);
      const roleTitle = ROLE_LABELS[account.role] || account.role;
      showSuccess(`Xin chào ${account.email} (${roleTitle})`, 'Đăng nhập thành công');
      navigate(defaultRouteForRole(account.role), { replace: true });
    } catch (err) {
      if (err.code === 'ACCOUNT_NOT_READY') {
        setAlert({
          tone: 'warn',
          title: 'Tài khoản đang hoàn tất hồ sơ (ACCOUNT_NOT_READY)',
          text: 'Hồ sơ bệnh nhân đang được hệ thống đối soát ở chế độ nền (PENDING_PROFILE). Vui lòng đợi vài giây rồi thử đăng nhập lại.',
        });
      } else {
        setAlert({
          tone: 'danger',
          title: `${err.code || 'LOGIN_FAILED'} (HTTP ${err.status || 0})`,
          text: err.message,
        });
      }
      showError(err, 'Đăng nhập thất bại');
    } finally {
      setLoading(false);
    }
  }

  function fillDemo(acc) {
    setAlert(null);
    setEmail(acc.email);
    setPassword(acc.password);
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <div className="brand" style={{ justifyContent: 'center' }}>
            <span className="brand-mark">H</span>
            <span>HealthHub Clinic</span>
          </div>
          <h1>Đăng nhập hệ thống</h1>
          <p>Hệ thống đặt lịch khám và quản lý hồ sơ y tế</p>
        </div>

        {alert && (
          <div className={`banner banner-${alert.tone}`}>
            <strong>{alert.title}</strong>
            <div style={{ marginTop: 4 }}>{alert.text}</div>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <FormField
            label="Email"
            name="email"
            type="email"
            value={email}
            onChange={setEmail}
            placeholder="benhnhan@healthhub.vn"
            required
          />
          <FormField
            label="Mật khẩu"
            name="password"
            type="password"
            value={password}
            onChange={setPassword}
            placeholder="Nhập mật khẩu"
            required
          />

          <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: 6 }} disabled={loading}>
            {loading ? 'Đang đăng nhập...' : 'Đăng nhập'}
          </button>
        </form>

        <div className="demo-box">
          <div className="demo-box-title">Điền nhanh tài khoản mẫu (sau khi chạy seed):</div>
          <div className="demo-grid">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                className="demo-chip"
                onClick={() => fillDemo(acc)}
              >
                <strong>{acc.label}</strong>
                <span>{acc.email}</span>
              </button>
            ))}
          </div>
        </div>

        <div style={{ marginTop: 16, textAlign: 'center', fontSize: 13.5, color: 'var(--text-muted)' }}>
          Bệnh nhân mới chưa có tài khoản? <Link to="/register">Đăng ký ngay</Link>
        </div>
      </div>
    </div>
  );
}
