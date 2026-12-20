import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  ArrowRight02Icon,
  Doctor01Icon,
  Key01Icon,
  Location01Icon,
  LockIcon,
  Mail01Icon,
  PlusSignIcon,
  RefreshIcon,
  Search01Icon,
  Shield01Icon,
  SmartPhone01Icon,
  SquareLock02Icon,
  SquareUnlock02Icon,
  UserAdd01Icon,
  UserIcon,
} from '@hugeicons/core-free-icons';
import { GlassActionButton } from '@/components/liquid-glass/glass-action-button';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { WhiteGlassButton } from '../components/FrostedControls';
import { api } from '../api';
import { ROLE_LABELS, useAuth } from '../auth/AuthContext';
import DataTable from '../components/DataTable';
import FormField from '../components/FormField';
import StatusBadge from '../components/StatusBadge';
import { useToast } from '../components/Toast';

export default function AdminPage({ section = 'account' }) {
  const { user, role } = useAuth();
  const { showSuccess, showError } = useToast();
  const navigate = useNavigate();

  // ===== ADMIN: Chuyên khoa & Bác sĩ =====
  const [specialties, setSpecialties] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [newSpecName, setNewSpecName] = useState('');
  const [newDocName, setNewDocName] = useState('');
  const [newDocSpecId, setNewDocSpecId] = useState('');
  const doctorFormRef = useRef(null);

  // ===== ADMIN: Cấp & khóa/mở tài khoản nhân viên =====
  const [accForm, setAccForm] = useState({
    email: '',
    password: '',
    role: 'RECEPTIONIST',
    fullName: '',
    phone: '',
    doctorId: '',
  });
  const [createdAccounts, setCreatedAccounts] = useState([]);
  const [statusAccId, setStatusAccId] = useState('');
  const [statusAccVal, setStatusAccVal] = useState('LOCKED');
  const accountFormRef = useRef(null);

  // ===== RECEPTIONIST / ADMIN: Quản lý bệnh nhân =====
  const [patientKeyword, setPatientKeyword] = useState('');
  const [patients, setPatients] = useState([]);
  const [loadingPatients, setLoadingPatients] = useState(false);
  const [walkIn, setWalkIn] = useState({
    fullName: '',
    phone: '',
    dateOfBirth: '',
    gender: '',
    address: '',
  });
  const walkInFormRef = useRef(null);

  // ===== PATIENT: Hồ sơ cá nhân =====
  const [myProfile, setMyProfile] = useState(null);
  const [profileForm, setProfileForm] = useState({
    fullName: '',
    phone: '',
    dateOfBirth: '',
    gender: '',
    address: '',
  });
  const profileFormRef = useRef(null);

  // ===== Đổi mật khẩu =====
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const passwordFormRef = useRef(null);

  const loadCatalog = useCallback(async () => {
    try {
      const [sRes, dRes] = await Promise.all([api.listSpecialties(), api.listDoctors()]);
      setSpecialties(sRes.data || []);
      setDoctors(dRes.data || []);
      if ((sRes.data || []).length > 0) {
        setNewDocSpecId((prev) => prev || sRes.data[0].id);
      }
    } catch (err) {
      showError(err, 'Không tải được danh mục chuyên khoa/bác sĩ');
    }
  }, [showError]);

  const loadPatients = useCallback(
    async (kw = '') => {
      setLoadingPatients(true);
      try {
        const res = await api.listPatients(kw.trim());
        setPatients(res.data || []);
      } catch (err) {
        showError(err, 'Không tải được danh sách bệnh nhân');
      } finally {
        setLoadingPatients(false);
      }
    },
    [showError]
  );

  const loadMyProfile = useCallback(async () => {
    try {
      const res = await api.getMyProfile();
      setMyProfile(res.data);
      setProfileForm({
        fullName: res.data.fullName || '',
        phone: res.data.phone || '',
        dateOfBirth: res.data.dateOfBirth || '',
        gender: res.data.gender || '',
        address: res.data.address || '',
      });
    } catch (err) {
      showError(err, 'Không tải được hồ sơ cá nhân');
    }
  }, [showError]);

  useEffect(() => {
    if ((section === 'catalog' || section === 'accounts') && role === 'ADMIN') {
      loadCatalog();
    } else if (section === 'patients' && (role === 'ADMIN' || role === 'RECEPTIONIST')) {
      loadPatients('');
    } else if (section === 'account' && role === 'PATIENT') {
      loadMyProfile();
    }
  }, [section, role, loadCatalog, loadPatients, loadMyProfile]);

  async function handleCreateSpecialty(e) {
    e.preventDefault();
    try {
      await api.createSpecialty(newSpecName.trim());
      setNewSpecName('');
      showSuccess('Đã thêm chuyên khoa mới.');
      await loadCatalog();
    } catch (err) {
      showError(err, 'Không thêm được chuyên khoa');
    }
  }

  async function runCreateDoctor() {
    if (doctorFormRef.current && !doctorFormRef.current.reportValidity()) {
      const e = new Error('VALIDATION');
      e.isValidation = true;
      throw e;
    }
    if (!newDocSpecId) throw new Error('Chưa chọn chuyên khoa.');
    await api.createDoctor({ name: newDocName.trim(), specialtyId: newDocSpecId });
    setNewDocName('');
    showSuccess('Đã thêm bác sĩ mới.');
    await loadCatalog();
  }

  async function runCreateAccount() {
    if (accountFormRef.current && !accountFormRef.current.reportValidity()) {
      const e = new Error('VALIDATION');
      e.isValidation = true;
      throw e;
    }
    if (accForm.role === 'DOCTOR' && !accForm.doctorId) {
      const err = new Error('Vui lòng chọn hồ sơ bác sĩ gắn với tài khoản.');
      showError(err, 'Thiếu thông tin');
      throw err;
    }
    const payload = {
      email: accForm.email.trim(),
      password: accForm.password,
      role: accForm.role,
      ...(accForm.fullName.trim() ? { fullName: accForm.fullName.trim() } : {}),
      ...(accForm.phone.trim() ? { phone: accForm.phone.trim() } : {}),
      ...(accForm.role === 'DOCTOR' ? { doctorId: accForm.doctorId } : {}),
    };
    const res = await api.createAccount(payload);
    setCreatedAccounts((prev) => [res.data, ...prev]);
    setAccForm({ email: '', password: '', role: 'RECEPTIONIST', fullName: '', phone: '', doctorId: '' });
    showSuccess(`Đã cấp tài khoản ${res.data.role} cho ${res.data.email}.`);
  }

  async function handleToggleAccountStatus(id, nextStatus) {
    try {
      const res = await api.updateAccountStatus(id, nextStatus);
      setCreatedAccounts((prev) => prev.map((a) => (a.id === id ? res.data : a)));
      showSuccess(`Đã chuyển tài khoản sang ${res.data.status}.`);
    } catch (err) {
      showError(err, 'Không đổi được trạng thái tài khoản');
    }
  }

  async function runCreateWalkIn() {
    if (walkInFormRef.current && !walkInFormRef.current.reportValidity()) {
      const e = new Error('VALIDATION');
      e.isValidation = true;
      throw e;
    }
    await api.createPatient({
      fullName: walkIn.fullName.trim(),
      phone: walkIn.phone.trim(),
      ...(walkIn.dateOfBirth ? { dateOfBirth: walkIn.dateOfBirth } : {}),
      ...(walkIn.gender ? { gender: walkIn.gender } : {}),
      ...(walkIn.address.trim() ? { address: walkIn.address.trim() } : {}),
    });
    setWalkIn({ fullName: '', phone: '', dateOfBirth: '', gender: '', address: '' });
    showSuccess('Đã tạo hồ sơ cho bệnh nhân vãng lai.');
    await loadPatients(patientKeyword);
  }

  async function handleTogglePatientStatus(patient) {
    const nextStatus = patient.status === 'ACTIVE' ? 'LOCKED' : 'ACTIVE';
    try {
      await api.updatePatientStatus(patient.id, nextStatus);
      showSuccess(`Đã chuyển bệnh nhân ${patient.fullName} sang ${nextStatus}.`);
      await loadPatients(patientKeyword);
    } catch (err) {
      showError(err, 'Không đổi được trạng thái bệnh nhân');
    }
  }

  async function runUpdateMyProfile() {
    if (!myProfile) throw new Error('Chưa tải được hồ sơ.');
    if (profileFormRef.current && !profileFormRef.current.reportValidity()) {
      const e = new Error('VALIDATION');
      e.isValidation = true;
      throw e;
    }
    const res = await api.updatePatient(myProfile.id, {
      fullName: profileForm.fullName.trim(),
      phone: profileForm.phone.trim(),
      dateOfBirth: profileForm.dateOfBirth || '',
      gender: profileForm.gender || '',
      address: profileForm.address.trim(),
    });
    setMyProfile(res.data);
    showSuccess('Đã cập nhật hồ sơ hành chính của bạn.');
  }

  async function runChangePassword() {
    if (passwordFormRef.current && !passwordFormRef.current.reportValidity()) {
      const e = new Error('VALIDATION');
      e.isValidation = true;
      throw e;
    }
    await api.changePassword(currentPassword, newPassword);
    setCurrentPassword('');
    setNewPassword('');
    showSuccess('Đã đổi mật khẩu thành công.');
  }

  const specNameById = Object.fromEntries(specialties.map((s) => [s.id, s.name]));

  // ===== 1. Màn hình Chuyên khoa & Bác sĩ (ADMIN) =====
  if (section === 'catalog') {
    return (
      <div>
        <div className="page-header">
          <div>
            <h1 className="page-title">Chuyên khoa &amp; Bác sĩ</h1>
            <p className="page-subtitle">Quản lý danh mục chuyên khoa và đội ngũ bác sĩ phòng khám</p>
          </div>
          <WhiteGlassButton
            type="button"
            size="md"
            className="text-slate-800"
            icon={<HugeiconsIcon icon={RefreshIcon} />}
            iconPosition="start"
            onClick={loadCatalog}
          >
            Làm mới
          </WhiteGlassButton>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="panel-card">
            <h2 className="panel-title">Danh mục chuyên khoa</h2>
            <form onSubmit={handleCreateSpecialty} className="mb-4 flex flex-wrap items-end gap-3">
              <FormField
                label="Tên chuyên khoa"
                name="newSpecName"
                size="md"
                value={newSpecName}
                onChange={setNewSpecName}
                placeholder="Nội tổng quát, Nhi khoa..."
                className="min-w-[200px] flex-1"
                required
              />
              <GlassButton
                type="submit"
                size="md"
                material="tinted"
                className="bg-teal-700 text-white"
                icon={<HugeiconsIcon icon={PlusSignIcon} />}
                iconPosition="start"
              >
                Thêm
              </GlassButton>
            </form>
            <DataTable
              rows={specialties}
              columns={[
                { key: 'name', header: 'Tên chuyên khoa' },
                { key: 'id', header: 'ID', render: (s) => <span className="mono">{s.id}</span> },
              ]}
            />
          </div>

          <div className="panel-card">
            <h2 className="panel-title">Đội ngũ bác sĩ</h2>
            <form ref={doctorFormRef} onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-5">
              <FormField
                label="Họ tên bác sĩ"
                name="newDocName"
                size="lg"
                value={newDocName}
                onChange={setNewDocName}
                placeholder="BS. Nguyễn Văn Minh"
                start={<HugeiconsIcon icon={Doctor01Icon} />}
                required
              />
              <FormField
                label="Chuyên khoa"
                name="newDocSpecId"
                type="select"
                glass
                value={newDocSpecId}
                onChange={setNewDocSpecId}
                required
                options={specialties.map((s) => ({ value: s.id, label: s.name }))}
              />
              <div className="pt-1">
                <GlassActionButton
                  size="md"
                  material="tinted"
                  className="bg-teal-700 text-white"
                  icon={<HugeiconsIcon icon={UserAdd01Icon} />}
                  pendingLabel="Đang thêm"
                  successLabel="Đã thêm bác sĩ"
                  errorLabel="Thử lại"
                  resetAfter={2000}
                  disabled={!newDocSpecId}
                  onAction={runCreateDoctor}
                  onActionError={(err) => {
                    if (!err?.isValidation) showError(err, 'Không thêm được bác sĩ');
                  }}
                >
                  Thêm bác sĩ
                </GlassActionButton>
              </div>
            </form>

            <div className="mt-5">
              <DataTable
                rows={doctors}
                columns={[
                  { key: 'name', header: 'Bác sĩ' },
                  { key: 'specialtyId', header: 'Chuyên khoa', render: (d) => specNameById[d.specialtyId] || d.specialtyId },
                  { key: 'id', header: 'doctorId', render: (d) => <span className="mono">{d.id}</span> },
                ]}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ===== 2. Màn hình Tài khoản nhân viên (ADMIN) =====
  if (section === 'accounts') {
    return (
      <div>
        <div className="page-header">
          <div>
            <h1 className="page-title">Tài khoản nhân viên</h1>
            <p className="page-subtitle">Cấp tài khoản cho Bác sĩ, Lễ tân, Quản trị viên và khóa/mở quyền đăng nhập</p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="panel-card">
            <h2 className="panel-title">Cấp tài khoản nhân viên mới</h2>
            <form ref={accountFormRef} onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-4">
              <FormField
                label="Email đăng nhập"
                name="accEmail"
                type="email"
                value={accForm.email}
                onChange={(v) => setAccForm((p) => ({ ...p, email: v }))}
                start={<HugeiconsIcon icon={Mail01Icon} />}
                required
              />
              <FormField
                label="Mật khẩu khởi tạo"
                name="accPassword"
                type="password"
                value={accForm.password}
                onChange={(v) => setAccForm((p) => ({ ...p, password: v }))}
                hint="Tối thiểu 8 ký tự, gồm chữ cái và chữ số"
                start={<HugeiconsIcon icon={LockIcon} />}
                required
              />
              <FormField
                label="Vai trò"
                name="accRole"
                type="select"
                glass
                value={accForm.role}
                onChange={(v) => setAccForm((p) => ({ ...p, role: v }))}
                options={[
                  { value: 'RECEPTIONIST', label: 'Lễ tân (RECEPTIONIST)' },
                  { value: 'DOCTOR', label: 'Bác sĩ (DOCTOR)' },
                  { value: 'ADMIN', label: 'Quản trị viên (ADMIN)' },
                ]}
              />
              {accForm.role === 'DOCTOR' && (
                <FormField
                  label="Gắn với hồ sơ bác sĩ (doctorId — bắt buộc)"
                  name="accDoctorId"
                  type="select"
                  value={accForm.doctorId}
                  onChange={(v) => setAccForm((p) => ({ ...p, doctorId: v }))}
                  required
                  options={[
                    { value: '', label: '-- Chọn bác sĩ --' },
                    ...doctors.map((d) => ({ value: d.id, label: `${d.name} (${d.id.slice(-6)})` })),
                  ]}
                />
              )}
              <FormField
                label="Họ tên nhân viên"
                name="accName"
                value={accForm.fullName}
                onChange={(v) => setAccForm((p) => ({ ...p, fullName: v }))}
                start={<HugeiconsIcon icon={UserIcon} />}
              />
              <div className="pt-1">
                <GlassActionButton
                  size="md"
                  material="tinted"
                  className="bg-teal-700 text-white"
                  icon={<HugeiconsIcon icon={Shield01Icon} />}
                  pendingLabel="Đang cấp tài khoản"
                  successLabel="Đã cấp xong"
                  errorLabel="Thử lại"
                  resetAfter={2000}
                  onAction={runCreateAccount}
                  onActionError={(err) => {
                    if (!err?.isValidation) showError(err, 'Không tạo được tài khoản nhân viên');
                  }}
                >
                  Cấp tài khoản
                </GlassActionButton>
              </div>
            </form>
          </div>

          <div className="panel-card">
            <h2 className="panel-title">Khóa / Mở khóa tài khoản</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleToggleAccountStatus(statusAccId.trim(), statusAccVal);
              }}
              className="flex flex-col gap-3.5"
            >
              <FormField
                label="Mã tài khoản (accountId)"
                name="statusAccId"
                value={statusAccId}
                onChange={setStatusAccId}
                placeholder="Nhập 24 ký tự hex"
                required
              />
              <FormField
                label="Trạng thái mới"
                name="statusAccVal"
                type="select"
                glass
                value={statusAccVal}
                onChange={setStatusAccVal}
                options={[
                  { value: 'LOCKED', label: 'LOCKED (Khóa & thu hồi token)' },
                  { value: 'ACTIVE', label: 'ACTIVE (Mở khóa)' },
                ]}
              />
              <div>
                <GlassButton
                  type="submit"
                  size="md"
                  material="tinted"
                  className="bg-amber-600 text-white"
                  icon={<HugeiconsIcon icon={statusAccVal === 'LOCKED' ? SquareLock02Icon : SquareUnlock02Icon} />}
                  iconPosition="start"
                >
                  Cập nhật trạng thái
                </GlassButton>
              </div>
            </form>

            {createdAccounts.length > 0 && (
              <div className="mt-5">
                <h4 className="mb-2 text-sm font-bold text-slate-800">Tài khoản vừa tạo trong phiên</h4>
                <DataTable
                  rows={createdAccounts}
                  columns={[
                    { key: 'email', header: 'Email' },
                    { key: 'role', header: 'Vai trò', render: (a) => <StatusBadge status={a.role} /> },
                    { key: 'status', header: 'Trạng thái', render: (a) => <StatusBadge status={a.status} /> },
                    {
                      key: 'action',
                      header: 'Thao tác',
                      render: (a) => (
                        <WhiteGlassButton
                          type="button"
                          size="sm"
                          className="text-slate-800"
                          onClick={() => handleToggleAccountStatus(a.id, a.status === 'ACTIVE' ? 'LOCKED' : 'ACTIVE')}
                        >
                          {a.status === 'ACTIVE' ? 'Khóa' : 'Mở'}
                        </WhiteGlassButton>
                      ),
                    },
                  ]}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ===== 3. Màn hình Quản lý bệnh nhân (RECEPTIONIST / ADMIN) =====
  if (section === 'patients') {
    return (
      <div>
        <div className="page-header">
          <div>
            <h1 className="page-title">Quản lý bệnh nhân</h1>
            <p className="page-subtitle">
              {role === 'RECEPTIONIST'
                ? 'Tra cứu thông tin hành chính, tạo hồ sơ bệnh nhân vãng lai và chuyển nhanh sang đặt lịch hộ'
                : 'Tra cứu danh sách bệnh nhân và khóa/mở quyền đặt lịch (BR01)'}
            </p>
          </div>
          <WhiteGlassButton
            type="button"
            size="md"
            className="text-slate-800"
            icon={<HugeiconsIcon icon={RefreshIcon} />}
            iconPosition="start"
            onClick={() => loadPatients(patientKeyword)}
          >
            Làm mới
          </WhiteGlassButton>
        </div>

        {role === 'RECEPTIONIST' && (
          <div className="panel-card">
            <h2 className="panel-title">Tiếp nhận bệnh nhân vãng lai mới (chưa có tài khoản)</h2>
            <form ref={walkInFormRef} onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-3.5">
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
                <FormField
                  label="Họ và tên"
                  name="wiName"
                  value={walkIn.fullName}
                  onChange={(v) => setWalkIn((p) => ({ ...p, fullName: v }))}
                  start={<HugeiconsIcon icon={UserIcon} />}
                  required
                />
                <FormField
                  label="Số điện thoại"
                  name="wiPhone"
                  value={walkIn.phone}
                  onChange={(v) => setWalkIn((p) => ({ ...p, phone: v }))}
                  placeholder="0912345678"
                  start={<HugeiconsIcon icon={SmartPhone01Icon} />}
                  required
                />
                <FormField
                  label="Ngày sinh"
                  name="wiDob"
                  type="date"
                  value={walkIn.dateOfBirth}
                  onChange={(v) => setWalkIn((p) => ({ ...p, dateOfBirth: v }))}
                />
              </div>
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                <FormField
                  label="Giới tính"
                  name="wiGender"
                  type="select"
                  glass
                  size="md"
                  value={walkIn.gender}
                  onChange={(v) => setWalkIn((p) => ({ ...p, gender: v }))}
                  options={[
                    { value: '', label: '-- Không bắt buộc --' },
                    { value: 'MALE', label: 'Nam' },
                    { value: 'FEMALE', label: 'Nữ' },
                    { value: 'OTHER', label: 'Khác' },
                  ]}
                />
                <FormField
                  label="Địa chỉ"
                  name="wiAddr"
                  size="md"
                  value={walkIn.address}
                  onChange={(v) => setWalkIn((p) => ({ ...p, address: v }))}
                  start={<HugeiconsIcon icon={Location01Icon} />}
                />
              </div>
              <div className="pt-1">
                <GlassActionButton
                  size="md"
                  material="tinted"
                  className="bg-teal-700 text-white"
                  icon={<HugeiconsIcon icon={UserAdd01Icon} />}
                  pendingLabel="Đang tạo hồ sơ"
                  successLabel="Đã tạo hồ sơ"
                  errorLabel="Thử lại"
                  resetAfter={2000}
                  onAction={runCreateWalkIn}
                  onActionError={(err) => {
                    if (!err?.isValidation) showError(err, 'Không tạo được hồ sơ bệnh nhân');
                  }}
                >
                  Tạo hồ sơ bệnh nhân
                </GlassActionButton>
              </div>
            </form>
          </div>
        )}

        <div className="panel-card">
          <h2 className="panel-title">Danh sách bệnh nhân</h2>
          <form
            className="mb-4 flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              loadPatients(patientKeyword);
            }}
          >
            <FormField
              label="Tìm theo tên hoặc SĐT"
              name="patientKeyword"
              size="md"
              value={patientKeyword}
              onChange={setPatientKeyword}
              placeholder="Nhập tên hoặc số điện thoại..."
              start={<HugeiconsIcon icon={Search01Icon} />}
              className="min-w-[240px] flex-1"
            />
            <GlassButton
              type="submit"
              size="md"
              material="tinted"
              className="bg-teal-700 text-white"
              icon={<HugeiconsIcon icon={Search01Icon} />}
              iconPosition="start"
              disabled={loadingPatients}
            >
              Tìm kiếm
            </GlassButton>
          </form>

          <DataTable
            loading={loadingPatients}
            rows={patients}
            columns={[
              { key: 'fullName', header: 'Họ và tên' },
              { key: 'phone', header: 'Số điện thoại' },
              { key: 'dateOfBirth', header: 'Ngày sinh', render: (p) => p.dateOfBirth || '—' },
              { key: 'status', header: 'Trạng thái', render: (p) => <StatusBadge status={p.status} /> },
              { key: 'id', header: 'Mã bệnh nhân', render: (p) => <span className="mono">{p.id}</span> },
              ...(role === 'RECEPTIONIST'
                ? [
                  {
                    key: 'book',
                    header: 'Thao tác',
                    render: (p) => (
                      <GlassButton
                        type="button"
                        size="sm"
                        material="tinted"
                        className="bg-teal-700 text-white"
                        icon={<HugeiconsIcon icon={ArrowRight02Icon} />}
                        disabled={p.status !== 'ACTIVE'}
                        onClick={() =>
                          navigate(
                            `/book?patientId=${encodeURIComponent(p.id)}&patientName=${encodeURIComponent(p.fullName)}&patientPhone=${encodeURIComponent(p.phone || '')}`
                          )
                        }
                      >
                        Đặt lịch hộ
                      </GlassButton>
                    ),
                  },
                ]
                : []),
              ...(role === 'ADMIN'
                ? [
                  {
                    key: 'actions',
                    header: 'Thao tác',
                    render: (p) => (
                      <GlassButton
                        type="button"
                        size="sm"
                        material="tinted"
                        className={p.status === 'ACTIVE' ? 'bg-rose-600 text-white' : 'bg-teal-700 text-white'}
                        icon={<HugeiconsIcon icon={p.status === 'ACTIVE' ? SquareLock02Icon : SquareUnlock02Icon} />}
                        iconPosition="start"
                        onClick={() => handleTogglePatientStatus(p)}
                      >
                        {p.status === 'ACTIVE' ? 'Khóa (BR01)' : 'Mở khóa'}
                      </GlassButton>
                    ),
                  },
                ]
                : []),
            ]}
          />
        </div>
      </div>
    );
  }

  // ===== 4. Màn hình Tài khoản cá nhân / Đổi mật khẩu =====
  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{role === 'PATIENT' ? 'Tài khoản cá nhân' : 'Đổi mật khẩu'}</h1>
          <p className="page-subtitle">
            Đang đăng nhập: <strong>{user?.email}</strong> ({ROLE_LABELS[role] || role})
          </p>
        </div>
      </div>

      <div className={role === 'PATIENT' ? 'grid grid-cols-1 gap-4 lg:grid-cols-2' : undefined}>
        {role === 'PATIENT' && (
          <div className="panel-card">
            <h2 className="panel-title">Hồ sơ hành chính của tôi</h2>
            {!myProfile ? (
              <div className="py-8 text-center text-sm text-slate-500">Đang tải hồ sơ...</div>
            ) : (
              <form ref={profileFormRef} onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-4">
                <FormField
                  label="Họ và tên"
                  name="myName"
                  value={profileForm.fullName}
                  onChange={(v) => setProfileForm((p) => ({ ...p, fullName: v }))}
                  start={<HugeiconsIcon icon={UserIcon} />}
                  required
                />
                <FormField
                  label="Số điện thoại"
                  name="myPhone"
                  value={profileForm.phone}
                  onChange={(v) => setProfileForm((p) => ({ ...p, phone: v }))}
                  start={<HugeiconsIcon icon={SmartPhone01Icon} />}
                  required
                />
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <FormField
                    label="Ngày sinh"
                    name="myDob"
                    type="date"
                    size="md"
                    value={profileForm.dateOfBirth}
                    onChange={(v) => setProfileForm((p) => ({ ...p, dateOfBirth: v }))}
                  />
                  <FormField
                    label="Giới tính"
                    name="myGender"
                    type="select"
                    glass
                    size="md"
                    value={profileForm.gender}
                    onChange={(v) => setProfileForm((p) => ({ ...p, gender: v }))}
                    options={[
                      { value: '', label: '-- Không chọn --' },
                      { value: 'MALE', label: 'Nam' },
                      { value: 'FEMALE', label: 'Nữ' },
                      { value: 'OTHER', label: 'Khác' },
                    ]}
                  />
                </div>
                <FormField
                  label="Địa chỉ"
                  name="myAddr"
                  value={profileForm.address}
                  onChange={(v) => setProfileForm((p) => ({ ...p, address: v }))}
                  start={<HugeiconsIcon icon={Location01Icon} />}
                />
                <div className="pt-1">
                  <GlassActionButton
                    size="md"
                    material="tinted"
                    className="bg-teal-700 text-white"
                    pendingLabel="Đang lưu"
                    successLabel="Đã cập nhật"
                    errorLabel="Thử lại"
                    resetAfter={2000}
                    onAction={runUpdateMyProfile}
                    onActionError={(err) => {
                      if (!err?.isValidation) showError(err, 'Không cập nhật được hồ sơ');
                    }}
                  >
                    Lưu thông tin
                  </GlassActionButton>
                </div>
              </form>
            )}
          </div>
        )}

        <div className={`panel-card ${role !== 'PATIENT' ? 'max-w-lg' : ''}`}>
          <h2 className="panel-title">Đổi mật khẩu đăng nhập</h2>
          <form
            ref={passwordFormRef}
            onSubmit={(e) => {
              e.preventDefault();
              if (role === 'PATIENT') {
                runChangePassword().catch((err) => {
                  if (!err?.isValidation) showError(err, 'Đổi mật khẩu thất bại');
                });
              }
            }}
            className="flex flex-col gap-3.5"
          >
            <FormField
              label="Mật khẩu hiện tại"
              name="currentPassword"
              type="password"
              value={currentPassword}
              onChange={setCurrentPassword}
              start={<HugeiconsIcon icon={LockIcon} />}
              required
            />
            <FormField
              label="Mật khẩu mới"
              name="newPassword"
              type="password"
              value={newPassword}
              onChange={setNewPassword}
              hint="Tối thiểu 8 ký tự, gồm ít nhất một chữ cái và một chữ số"
              start={<HugeiconsIcon icon={Key01Icon} />}
              required
            />
            <div className="pt-1">
              {role === 'PATIENT' ? (
                /* Giữ đúng quy tắc tối đa 1 GlassActionButton / màn hình: PATIENT đã có GlassActionButton ở card hồ sơ */
                <GlassButton
                  type="submit"
                  size="md"
                  material="tinted"
                  className="bg-teal-700 text-white"
                  icon={<HugeiconsIcon icon={Key01Icon} />}
                  iconPosition="start"
                >
                  Cập nhật mật khẩu
                </GlassButton>
              ) : (
                <GlassActionButton
                  size="md"
                  material="tinted"
                  className="bg-teal-700 text-white"
                  icon={<HugeiconsIcon icon={Key01Icon} />}
                  pendingLabel="Đang cập nhật"
                  successLabel="Đã đổi mật khẩu"
                  errorLabel="Thử lại"
                  resetAfter={2200}
                  onAction={runChangePassword}
                  onActionError={(err) => {
                    if (!err?.isValidation) showError(err, 'Đổi mật khẩu thất bại');
                  }}
                >
                  Cập nhật mật khẩu
                </GlassActionButton>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
