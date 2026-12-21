import React, { createContext, useCallback, useContext } from 'react';
import { GlassToaster, toast } from '@/components/liquid-glass/glass-toast';

const ToastContext = createContext(null);

function buildErrorDescription(message, code, correlationId, retryAfter) {
  const hasMeta = Boolean(code || correlationId || retryAfter);
  if (!hasMeta) return message;
  return (
    <div className="flex flex-col gap-1.5">
      <span>{message}</span>
      <div className="flex flex-wrap gap-1.5 font-mono text-[11px] opacity-75">
        {code && <span className="rounded-md bg-black/8 px-1.5 py-0.5">code: {code}</span>}
        {retryAfter && <span className="rounded-md bg-black/8 px-1.5 py-0.5">retry-after: {retryAfter}s</span>}
        {correlationId && <span className="rounded-md bg-black/8 px-1.5 py-0.5">cid: {correlationId.slice(0, 12)}…</span>}
      </div>
    </div>
  );
}

export function ToastProvider({ children }) {
  const pushToast = useCallback(
    ({ type = 'info', title, message, code, correlationId, retryAfter, durationMs = 5500 }) => {
      const description = buildErrorDescription(message, code, correlationId, retryAfter);
      const opts = {
        description,
        duration: durationMs > 0 ? durationMs : Infinity,
      };
      if (type === 'success') return toast.success(title || 'Thành công', opts);
      if (type === 'warn') return toast.warning(title || 'Đang xử lý', opts);
      if (type === 'error') return toast.error(title || 'Thao tác không thành công', opts);
      return toast.info(title || 'Thông báo', opts);
    },
    []
  );

  const showSuccess = useCallback(
    (message, title = 'Thành công') => pushToast({ type: 'success', title, message, durationMs: 4800 }),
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
      <GlassToaster
        side="bottom"
        align="end"
        title="Thông báo"
        aria-label="Thông báo hệ thống"
        labels={{ less: 'Thu gọn', clear: 'Xóa hết' }}
        maxVisible={4}
      />
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast phải được dùng bên trong ToastProvider');
  return ctx;
}

export default ToastProvider;
