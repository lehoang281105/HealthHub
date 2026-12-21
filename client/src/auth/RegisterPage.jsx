import React, { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  ArrowRight02Icon,
  HealthIcon,
  Location01Icon,
  LockIcon,
  Mail01Icon,
  SmartPhone01Icon,
  UserIcon,
} from '@hugeicons/core-free-icons';
import { GlassButton } from '@/components/liquid-glass/glass-button';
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

  const formRef = useRef(null);
  const update = (key) => (val) => setForm((prev) => ({ ...prev, [key]: val }));

  async function handleSubmit(e) {
    e.preventDefault();
    if (formRef.current && !formRef.current.reportValidity()) return;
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
    <div className="clinical-mesh-bg relative isolate flex min-h-dvh items-center justify-center px-4 py-8">
      <div className="w-full max-w-[540px] rounded-[24px] border border-white/90 bg-white/96 p-7 shadow-[0_18px_50px_-24px_rgba(15,23,42,0.2)]">
        <div className="mb-6 text-center">
          <div className="mb-3 flex items-center justify-center gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white shadow-sm">
              <HugeiconsIcon icon={HealthIcon} size={20} strokeWidth={2} />
            </span>
            <span className="text-[19px] font-extrabold tracking-tight text-teal-700">
              HealthHub Clinic
            </span>
          </div>
          <h1 className="m-0 text-[22px] font-extrabold tracking-tight text-slate-900">
            Đăng ký tài khoản bệnh nhân
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Khởi tạo đồng thời tài khoản đăng nhập và hồ sơ hành chính
          </p>
        </div>

        {pendingInfo && (
          <div className="banner banner-warn">
            <strong>202 Accepted — Đang hoàn tất hồ sơ (PENDING_PROFILE)</strong>
            <div className="mt-1.5">
              Tài khoản <strong>{pendingInfo.email}</strong> đã được tiếp nhận, nhưng Patient Service chưa phản hồi kịp.
              Hệ thống đang tự động đối soát nền để tạo hồ sơ cho bạn. Vui lòng thử đăng nhập sau vài giây.
            </div>
            <div className="mt-3">
              <GlassButton
                type="button"
                size="sm"
                material="tinted"
                className="bg-teal-700 text-white"
                icon={<HugeiconsIcon icon={ArrowRight02Icon} />}
                onClick={() => navigate('/login', { state: { email: pendingInfo.email } })}
              >
                Chuyển sang đăng nhập
              </GlassButton>
            </div>
          </div>
        )}

        {errBanner && (
          <div className="banner banner-danger">
            <strong>
              {errBanner.code} (HTTP {errBanner.status})
            </strong>
            <div className="mt-1">{errBanner.message}</div>
          </div>
        )}

        <form ref={formRef} onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <FormField
              label="Email"
              name="email"
              type="email"
              value={form.email}
              onChange={update('email')}
              placeholder="nguyenvana@gmail.com"
              start={<HugeiconsIcon icon={Mail01Icon} />}
              autoComplete="email"
              required
            />
            <FormField
              label="Mật khẩu"
              name="password"
              type="password"
              value={form.password}
              onChange={update('password')}
              placeholder="Tối thiểu 8 ký tự, chữ & số"
              start={<HugeiconsIcon icon={LockIcon} />}
              autoComplete="new-password"
              required
            />
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <FormField
              label="Họ và tên"
              name="fullName"
              value={form.fullName}
              onChange={update('fullName')}
              placeholder="Nguyễn Văn An"
              start={<HugeiconsIcon icon={UserIcon} />}
              required
            />
            <FormField
              label="Số điện thoại"
              name="phone"
              value={form.phone}
              onChange={update('phone')}
              placeholder="0912345678"
              hint="10 chữ số, bắt đầu bằng 0"
              start={<HugeiconsIcon icon={SmartPhone01Icon} />}
              required
            />
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <FormField
              label="Ngày sinh"
              name="dateOfBirth"
              type="date"
              size="md"
              value={form.dateOfBirth}
              onChange={update('dateOfBirth')}
            />
            <FormField
              label="Giới tính"
              name="gender"
              type="select"
              glass
              size="md"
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
            start={<HugeiconsIcon icon={Location01Icon} />}
          />

          <div className="mt-1">
            <GlassButton
              type="submit"
              size="lg"
              material="tinted"
              className="w-full bg-teal-700 text-white"
              disabled={loading}
            >
              {loading ? 'Đang gửi đăng ký...' : 'Tạo tài khoản'}
            </GlassButton>
          </div>
        </form>

        <div className="mt-5 text-center text-sm text-slate-500">
          Đã có tài khoản?{' '}
          <Link to="/login" className="font-semibold text-teal-700 hover:underline">
            Quay lại đăng nhập
          </Link>
        </div>
      </div>
    </div>
  );
}
