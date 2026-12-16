import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import FormField from '../components/FormField';
import { useToast } from '../components/Toast';
import { defaultRouteForRole, useAuth } from './AuthContext';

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
      showSuccess(`Xin chào ${account.email} (${account.role})`, 'Đăng nhập thành công');
      const target = location.state?.from || defaultRouteForRole(account.role);
      navigate(target, { replace: true });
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

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <div className="brand" style={{ justifyContent: 'center' }}>
            <span className="brand-mark">H</span>
            <span>HealthHub Clinic</span>
          </div>
          <h1>Đăng nhập hệ thống</h1>
          <p>Đặt lịch khám và quản lý hồ sơ y tế (Microservices)</p>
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

        <div style={{ marginTop: 18, textAlign: 'center', fontSize: 13.5, color: 'var(--text-muted)' }}>
          Bệnh nhân mới chưa có tài khoản? <Link to="/register">Đăng ký ngay</Link>
        </div>
      </div>
    </div>
  );
}
