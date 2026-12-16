import React, { createContext, useCallback, useContext, useState } from 'react';

const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    ({ type = 'info', title, message, code, correlationId, retryAfter, durationMs = 5500 }) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, type, title, message, code, correlationId, retryAfter }]);
      if (durationMs > 0) {
        setTimeout(() => removeToast(id), durationMs);
      }
      return id;
    },
    [removeToast]
  );

  const showSuccess = useCallback(
    (message, title = 'Thành công') => pushToast({ type: 'success', title, message }),
    [pushToast]
  );

  const showPending = useCallback(
    (message, title = 'Đang xử lý (202 Accepted)') =>
      pushToast({ type: 'warn', title, message, durationMs: 8000 }),
    [pushToast]
  );

  const showError = useCallback(
    (err, fallbackTitle = 'Thao tác không thành công') => {
      const message = err?.message || String(err || 'Đã xảy ra lỗi');
      pushToast({
        type: 'error',
        title: err?.status ? `${fallbackTitle} (HTTP ${err.status})` : fallbackTitle,
        message,
        code: err?.code,
        correlationId: err?.correlationId,
        retryAfter: err?.retryAfter,
        durationMs: 7500,
      });
    },
    [pushToast]
  );

  return (
    <ToastContext.Provider value={{ pushToast, showSuccess, showPending, showError }}>
      {children}
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast-item toast-${t.type}`}>
            <div className="toast-head">
              <span>{t.title}</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ padding: '1px 7px' }}
                onClick={() => removeToast(t.id)}
                aria-label="Đóng thông báo"
              >
                ×
              </button>
            </div>
            <div>{t.message}</div>
            {(t.code || t.correlationId || t.retryAfter) && (
              <div className="toast-meta">
                {t.code && <span>code: {t.code}</span>}
                {t.retryAfter && <span>retry-after: {t.retryAfter}s</span>}
                {t.correlationId && <span>cid: {t.correlationId.slice(0, 12)}…</span>}
              </div>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast phải được dùng bên trong ToastProvider');
  return ctx;
}

export default ToastProvider;
