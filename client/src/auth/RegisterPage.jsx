import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import FormField from '../components/FormField';
import { useToast } from '../components/Toast';
import { defaultRouteForRole, useAuth } from './AuthContext';

export default function RegisterPage() {
  const { register } = useAuth();
  const { showSuccess, showPending, showError } = useToast();
  const navigate = useNavigate();

  const [form, setForm] = useState({
    email: '',
    password: '',
    fullName: '',
    phone: '',
    dateOfBirth: '',
    gender: '',
    address: '',
  });
  const [loading, setLoading] = useState(false);
  const [pendingInfo, setPendingInfo] = useState(null);
  const [errBanner, setErrBanner] = useState(null);

  const update = (key) => (val) => setForm((prev) => ({ ...prev, [key]: val }));

  async function handleSubmit(e) {
    e.preventDefault();
    setErrBanner(null);
    setPendingInfo(null);
    setLoading(true);
    try {
      const payload = {
        email: form.email.trim(),
        password: form.password,
        fullName: form.fullName.trim(),
        phone: form.phone.trim(),
        ...(form.dateOfBirth ? { dateOfBirth: form.dateOfBirth } : {}),
        ...(form.gender ? { gender: form.gender } : {}),
        ...(form.address.trim() ? { address: form.address.trim() } : {}),
      };

      const result = await register(payload);
      if (result.pendingProfile) {
        setPendingInfo(result.account);
        showPending(
          'Patient Service hiện đang bận. Tài khoản đã ở trạng thái PENDING_PROFILE và sẽ tự kích hoạt sau vài giây.',
          'Đã tiếp nhận đăng ký (202)'
        );
      } else {
        showSuccess('Tạo tài khoản và hồ sơ bệnh nhân thành công!', 'Đăng ký hoàn tất (201)');
        navigate(defaultRouteForRole(result.account.role), { replace: true });
      }
    } catch (err) {
      setErrBanner(err);
      showError(err, 'Đăng ký không thành công');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card" style={{ maxWidth: 540 }}>
        <div className="auth-header">
          <div className="brand" style={{ justifyContent: 'center' }}>
            <span className="brand-mark">H</span>
            <span>HealthHub Clinic</span>
          </div>
          <h1>Đăng ký tài khoản bệnh nhân</h1>
          <p>Khởi tạo đồng thời tài khoản đăng nhập và hồ sơ hành chính</p>
        </div>

        {pendingInfo && (
          <div className="banner banner-warn">
            <strong>202 Accepted — Đang hoàn tất hồ sơ (PENDING_PROFILE)</strong>
            <div style={{ marginTop: 6 }}>
              Tài khoản <strong>{pendingInfo.email}</strong> đã được tiếp nhận, nhưng Patient Service chưa phản hồi kịp.
              Hệ thống đang tự động đối soát nền để tạo hồ sơ cho bạn. Vui lòng thử đăng nhập sau vài giây.
            </div>
            <div style={{ marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => navigate('/login', { state: { email: pendingInfo.email } })}
              >
                Chuyển sang đăng nhập
              </button>
            </div>
          </div>
        )}

        {errBanner && (
          <div className="banner banner-danger">
            <strong>
              {errBanner.code} (HTTP {errBanner.status})
            </strong>
            <div style={{ marginTop: 4 }}>{errBanner.message}</div>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="grid-2">
            <FormField
              label="Email"
              name="email"
              type="email"
              value={form.email}
              onChange={update('email')}
              placeholder="nguyenvana@gmail.com"
              required
            />
            <FormField
              label="Mật khẩu"
              name="password"
              type="password"
              value={form.password}
              onChange={update('password')}
              placeholder="Tối thiểu 8 ký tự, gồm chữ và số"
              required
            />
          </div>

          <div className="grid-2">
            <FormField
              label="Họ và tên"
              name="fullName"
              value={form.fullName}
              onChange={update('fullName')}
              placeholder="Nguyễn Văn An"
              required
            />
            <FormField
              label="Số điện thoại"
              name="phone"
              value={form.phone}
              onChange={update('phone')}
              placeholder="0912345678"
              hint="10 chữ số, bắt đầu bằng 0"
              required
            />
          </div>

          <div className="grid-2">
            <FormField
              label="Ngày sinh"
              name="dateOfBirth"
              type="date"
              value={form.dateOfBirth}
              onChange={update('dateOfBirth')}
            />
            <FormField
              label="Giới tính"
              name="gender"
              type="select"
              value={form.gender}
              onChange={update('gender')}
              options={[
                { value: '', label: '-- Không bắt buộc --' },
                { value: 'MALE', label: 'Nam (MALE)' },
                { value: 'FEMALE', label: 'Nữ (FEMALE)' },
                { value: 'OTHER', label: 'Khác (OTHER)' },
              ]}
            />
          </div>

          <FormField
            label="Địa chỉ"
            name="address"
            value={form.address}
            onChange={update('address')}
            placeholder="Số nhà, đường, quận/huyện..."
          />

          <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: 6 }} disabled={loading}>
            {loading ? 'Đang gửi đăng ký...' : 'Tạo tài khoản'}
          </button>
        </form>

        <div style={{ marginTop: 18, textAlign: 'center', fontSize: 13.5, color: 'var(--text-muted)' }}>
          Đã có tài khoản? <Link to="/login">Quay lại đăng nhập</Link>
        </div>
      </div>
    </div>
  );
}
