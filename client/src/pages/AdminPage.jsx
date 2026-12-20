import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, formatDateTimeVN } from '../api';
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

  // ===== PATIENT: Hồ sơ cá nhân =====
  const [myProfile, setMyProfile] = useState(null);
  const [profileForm, setProfileForm] = useState({
    fullName: '',
    phone: '',
    dateOfBirth: '',
    gender: '',
    address: '',
  });

  // ===== Đổi mật khẩu =====
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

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

  async function handleCreateDoctor(e) {
    e.preventDefault();
    try {
      await api.createDoctor({ name: newDocName.trim(), specialtyId: newDocSpecId });
      setNewDocName('');
      showSuccess('Đã thêm bác sĩ mới.');
      await loadCatalog();
    } catch (err) {
      showError(err, 'Không thêm được bác sĩ');
    }
  }

  async function handleCreateAccount(e) {
    e.preventDefault();
    try {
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
    } catch (err) {
      showError(err, 'Không tạo được tài khoản nhân viên');
    }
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

  async function handleCreateWalkIn(e) {
    e.preventDefault();
    try {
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
    } catch (err) {
      showError(err, 'Không tạo được hồ sơ bệnh nhân');
    }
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

  async function handleUpdateMyProfile(e) {
    e.preventDefault();
    if (!myProfile) return;
    try {
      const res = await api.updatePatient(myProfile.id, {
        fullName: profileForm.fullName.trim(),
        phone: profileForm.phone.trim(),
        dateOfBirth: profileForm.dateOfBirth || '',
        gender: profileForm.gender || '',
        address: profileForm.address.trim(),
      });
      setMyProfile(res.data);
      showSuccess('Đã cập nhật hồ sơ hành chính của bạn.');
    } catch (err) {
      showError(err, 'Không cập nhật được hồ sơ');
    }
  }

  async function handleChangePassword(e) {
    e.preventDefault();
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      showSuccess('Đã đổi mật khẩu thành công.');
    } catch (err) {
      showError(err, 'Đổi mật khẩu thất bại');
    }
  }

  const specNameById = Object.fromEntries(specialties.map((s) => [s.id, s.name]));

  // ===== 1. Màn hình Chuyên khoa & Bác sĩ (ADMIN) =====
  if (section === 'catalog') {
    return (
      <div>
        <div className="page-header">
          <div>
            <h1 className="page-title">Chuyên khoa & Bác sĩ</h1>
            <p className="page-subtitle">Quản lý danh mục chuyên khoa và đội ngũ bác sĩ phòng khám</p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={loadCatalog}>
            Làm mới
          </button>
        </div>

        <div className="grid-2">
          <div className="card">
            <h2 className="card-title">Danh mục chuyên khoa</h2>
            <form onSubmit={handleCreateSpecialty} className="filter-bar">
              <FormField
                label="Tên chuyên khoa"
                name="newSpecName"
                value={newSpecName}
                onChange={setNewSpecName}
                placeholder="Nội tổng quát, Nhi khoa..."
                required
              />
              <button type="submit" className="btn btn-primary">
                Thêm
              </button>
            </form>
            <DataTable
              rows={specialties}
              columns={[
                { key: 'name', header: 'Tên chuyên khoa' },
                { key: 'id', header: 'ID', render: (s) => <span className="mono">{s.id}</span> },
              ]}
            />
          </div>

          <div className="card">
            <h2 className="card-title">Đội ngũ bác sĩ</h2>
            <form onSubmit={handleCreateDoctor}>
              <FormField
                label="Họ tên bác sĩ"
                name="newDocName"
                value={newDocName}
                onChange={setNewDocName}
                placeholder="BS. Nguyễn Văn Minh"
                required
              />
              <FormField
                label="Chuyên khoa"
                name="newDocSpecId"
                type="select"
                value={newDocSpecId}
                onChange={setNewDocSpecId}
                required
                options={specialties.map((s) => ({ value: s.id, label: s.name }))}
              />
              <button type="submit" className="btn btn-primary" disabled={!newDocSpecId}>
                Thêm bác sĩ
              </button>
            </form>

            <div style={{ marginTop: 16 }}>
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

        <div className="grid-2">
          <div className="card">
            <h2 className="card-title">Cấp tài khoản nhân viên mới</h2>
            <form onSubmit={handleCreateAccount}>
              <FormField
                label="Email đăng nhập"
                name="accEmail"
                type="email"
                value={accForm.email}
                onChange={(v) => setAccForm((p) => ({ ...p, email: v }))}
                required
              />
              <FormField
                label="Mật khẩu khởi tạo"
                name="accPassword"
                type="password"
                value={accForm.password}
                onChange={(v) => setAccForm((p) => ({ ...p, password: v }))}
                hint="Tối thiểu 8 ký tự, gồm chữ cái và chữ số"
                required
              />
              <FormField
                label="Vai trò"
                name="accRole"
                type="select"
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
              />
              <button type="submit" className="btn btn-primary">
                Cấp tài khoản
              </button>
            </form>
          </div>

          <div className="card">
            <h2 className="card-title">Khóa / Mở khóa tài khoản</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleToggleAccountStatus(statusAccId.trim(), statusAccVal);
              }}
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
                value={statusAccVal}
                onChange={setStatusAccVal}
                options={[
                  { value: 'LOCKED', label: 'LOCKED (Khóa & thu hồi token)' },
                  { value: 'ACTIVE', label: 'ACTIVE (Mở khóa)' },
                ]}
              />
              <button type="submit" className="btn btn-warn">
                Cập nhật trạng thái
              </button>
            </form>

            {createdAccounts.length > 0 && (
              <div style={{ marginTop: 18 }}>
                <h4 style={{ margin: '0 0 8px' }}>Tài khoản vừa tạo trong phiên</h4>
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
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleToggleAccountStatus(a.id, a.status === 'ACTIVE' ? 'LOCKED' : 'ACTIVE')}
                        >
                          {a.status === 'ACTIVE' ? 'Khóa' : 'Mở'}
                        </button>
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
          <button type="button" className="btn btn-secondary" onClick={() => loadPatients(patientKeyword)}>
            Làm mới
          </button>
        </div>

        {role === 'RECEPTIONIST' && (
          <div className="card">
            <h2 className="card-title">Tiếp nhận bệnh nhân vãng lai mới (chưa có tài khoản)</h2>
            <form onSubmit={handleCreateWalkIn}>
              <div className="grid-3">
                <FormField
                  label="Họ và tên"
                  name="wiName"
                  value={walkIn.fullName}
                  onChange={(v) => setWalkIn((p) => ({ ...p, fullName: v }))}
                  required
                />
                <FormField
                  label="Số điện thoại"
                  name="wiPhone"
                  value={walkIn.phone}
                  onChange={(v) => setWalkIn((p) => ({ ...p, phone: v }))}
                  placeholder="0912345678"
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
              <div className="grid-2">
                <FormField
                  label="Giới tính"
                  name="wiGender"
                  type="select"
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
                  value={walkIn.address}
                  onChange={(v) => setWalkIn((p) => ({ ...p, address: v }))}
                />
              </div>
              <button type="submit" className="btn btn-primary">
                Tạo hồ sơ bệnh nhân
              </button>
            </form>
          </div>
        )}

        <div className="card">
          <h2 className="card-title">Danh sách bệnh nhân</h2>
          <form
            className="filter-bar"
            onSubmit={(e) => {
              e.preventDefault();
              loadPatients(patientKeyword);
            }}
          >
            <FormField
              label="Tìm theo tên hoặc SĐT"
              name="patientKeyword"
              value={patientKeyword}
              onChange={setPatientKeyword}
              placeholder="Nhập tên hoặc số điện thoại..."
            />
            <button type="submit" className="btn btn-primary" disabled={loadingPatients}>
              Tìm kiếm
            </button>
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
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={p.status !== 'ACTIVE'}
                          onClick={() =>
                            navigate(
                              `/book?patientId=${encodeURIComponent(p.id)}&patientName=${encodeURIComponent(p.fullName)}&patientPhone=${encodeURIComponent(p.phone || '')}`
                            )
                          }
                        >
                          Đặt lịch hộ →
                        </button>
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
                        <button
                          type="button"
                          className={`btn btn-sm ${p.status === 'ACTIVE' ? 'btn-danger' : 'btn-primary'}`}
                          onClick={() => handleTogglePatientStatus(p)}
                        >
                          {p.status === 'ACTIVE' ? 'Khóa (BR01)' : 'Mở khóa'}
                        </button>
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

      <div className={role === 'PATIENT' ? 'grid-2' : undefined}>
        {role === 'PATIENT' && (
          <div className="card">
            <h2 className="card-title">Hồ sơ hành chính của tôi</h2>
            {!myProfile ? (
              <div className="empty-state">Đang tải hồ sơ...</div>
            ) : (
              <form onSubmit={handleUpdateMyProfile}>
                <FormField
                  label="Họ và tên"
                  name="myName"
                  value={profileForm.fullName}
                  onChange={(v) => setProfileForm((p) => ({ ...p, fullName: v }))}
                  required
                />
                <FormField
                  label="Số điện thoại"
                  name="myPhone"
                  value={profileForm.phone}
                  onChange={(v) => setProfileForm((p) => ({ ...p, phone: v }))}
                  required
                />
                <div className="grid-2">
                  <FormField
                    label="Ngày sinh"
                    name="myDob"
                    type="date"
                    value={profileForm.dateOfBirth}
                    onChange={(v) => setProfileForm((p) => ({ ...p, dateOfBirth: v }))}
                  />
                  <FormField
                    label="Giới tính"
                    name="myGender"
                    type="select"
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
                />
                <button type="submit" className="btn btn-primary">
                  Lưu thông tin
                </button>
              </form>
            )}
          </div>
        )}

        <div className="card" style={role !== 'PATIENT' ? { maxWidth: 480 } : undefined}>
          <h2 className="card-title">Đổi mật khẩu đăng nhập</h2>
          <form onSubmit={handleChangePassword}>
            <FormField
              label="Mật khẩu hiện tại"
              name="currentPassword"
              type="password"
              value={currentPassword}
              onChange={setCurrentPassword}
              required
            />
            <FormField
              label="Mật khẩu mới"
              name="newPassword"
              type="password"
              value={newPassword}
              onChange={setNewPassword}
              hint="Tối thiểu 8 ký tự, gồm ít nhất một chữ cái và một chữ số"
              required
            />
            <button type="submit" className="btn btn-primary">
              Cập nhật mật khẩu
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
