import React, { useCallback, useEffect, useState } from 'react';
import { api, formatDateTimeVN } from '../api';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import { useToast } from '../components/Toast';

export default function NotificationsPage() {
  const { showSuccess, showError } = useToast();
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listNotifications();
      setNotifications(res.data || []);
    } catch (err) {
      showError(err, 'Không tải được thông báo');
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  async function handleMarkRead(id) {
    try {
      await api.markNotificationRead(id);
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
      window.dispatchEvent(new Event('healthhub:refresh-badges'));
      showSuccess('Đã đánh dấu đã đọc.');
    } catch (err) {
      showError(err, 'Không cập nhật được trạng thái thông báo');
    }
  }

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            Thông báo của tôi{' '}
            {unreadCount > 0 && <StatusBadge status="UNREAD" label={`${unreadCount} chưa đọc`} tone="danger" />}
          </h1>
          <p className="page-subtitle">
            Cập nhật xác nhận lịch, hủy lịch, kết quả đối soát và thông báo bác sĩ nghỉ đột xuất (RabbitMQ)
          </p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={loadNotifications} disabled={loading}>
          Làm mới thông báo
        </button>
      </div>

      <div className="card">
        <DataTable
          loading={loading}
          rows={notifications}
          emptyText="Bạn chưa có thông báo nào."
          rowClassName={(row) => (!row.read ? 'unread-row' : undefined)}
          columns={[
            { key: 'createdAt', header: 'Thời điểm', render: (n) => formatDateTimeVN(n.createdAt) },
            { key: 'type', header: 'Loại thông báo', render: (n) => <StatusBadge status={n.type} /> },
            { key: 'message', header: 'Nội dung' },
            {
              key: 'appointmentId',
              header: 'Mã lịch hẹn',
              render: (n) => <span className="mono">{n.appointmentId || '—'}</span>,
            },
            {
              key: 'read',
              header: 'Trạng thái',
              render: (n) =>
                n.read ? (
                  <StatusBadge status="READ" label="Đã đọc" tone="neutral" />
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => handleMarkRead(n.id)}
                  >
                    Đánh dấu đã đọc
                  </button>
                ),
            },
          ]}
        />
      </div>
    </div>
  );
}
