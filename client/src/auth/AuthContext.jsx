import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, clearSession, getSession, setSession, subscribeSession } from '../api';

const AuthContext = createContext(null);

export const ROLE_LABELS = {
  PATIENT: 'Bệnh nhân',
  RECEPTIONIST: 'Lễ tân',
  DOCTOR: 'Bác sĩ',
  ADMIN: 'Quản trị viên',
};

export function defaultRouteForRole(role) {
  switch (role) {
    case 'PATIENT':
      return '/book';
    case 'RECEPTIONIST':
    case 'DOCTOR':
      return '/appointments';
    case 'ADMIN':
      return '/admin/catalog';
    default:
      return '/login';
  }
}

export function AuthProvider({ children }) {
  const [session, setLocalSession] = useState(() => getSession());

  useEffect(() => {
    return subscribeSession((next) => setLocalSession(next));
  }, []);

  const login = useCallback(async (email, password, { deferCommit = false } = {}) => {
    const { data } = await api.login(email, password);
    const next = {
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
      expiresIn: data.expiresIn,
      account: data.account,
    };
    if (deferCommit) {
      return {
        account: next.account,
        commit: () => setSession(next),
      };
    }
    setSession(next);
    return next.account;
  }, []);

  const register = useCallback(async (payload) => {
    const res = await api.register(payload);
    if (res.status === 202) {
      return { pendingProfile: true, account: res.data?.account };
    }
    const next = {
      accessToken: res.data.accessToken,
      refreshToken: res.data.refreshToken,
      expiresIn: res.data.expiresIn,
      account: res.data.account,
    };
    setSession(next);
    return { pendingProfile: false, account: next.account };
  }, []);

  const logout = useCallback(async () => {
    const current = getSession();
    try {
      if (current?.accessToken) {
        await api.logout(current.refreshToken);
      }
    } catch {
      // Vẫn xóa phiên cục bộ nếu Gateway/Identity tạm thời không phản hồi
    } finally {
      clearSession();
    }
  }, []);

  const user = session?.account || null;

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        role: user?.role || null,
        isAuthenticated: Boolean(session?.accessToken && user),
        login,
        register,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth phải được dùng bên trong AuthProvider');
  return ctx;
}

export default AuthContext;
