import React from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { defaultRouteForRole, useAuth } from './AuthContext';

export default function ProtectedRoute({ roles, children }) {
  const { isAuthenticated, role } = useAuth();
  const location = useLocation();

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (roles && roles.length > 0 && !roles.includes(role)) {
    return (
      <div className="card">
        <div className="banner banner-danger" style={{ marginBottom: 14 }}>
          <strong>403 FORBIDDEN — Không có quyền truy cập</strong>
          <div style={{ marginTop: 4 }}>
            Vai trò hiện tại (<strong>{role}</strong>) không được phép truy cập trang này.
          </div>
        </div>
        <Link className="btn btn-primary" to={defaultRouteForRole(role)}>
          Quay về trang chính
        </Link>
      </div>
    );
  }

  return children;
}
