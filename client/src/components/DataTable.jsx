import React from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import { FileSearchIcon } from '@hugeicons/core-free-icons';

export default function DataTable({
  columns,
  rows,
  loading = false,
  emptyText = 'Không có dữ liệu phù hợp.',
  rowKey = (row) => row.id,
  rowClassName,
  onRowClick,
}) {
  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200/80 bg-slate-50/70 py-10 text-sm text-slate-500">
        <span className="size-5 animate-spin rounded-full border-2 border-teal-600 border-t-transparent" />
        <span>Đang tải dữ liệu...</span>
      </div>
    );
  }

  if (!rows || rows.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 py-10 text-center text-sm text-slate-500">
        <HugeiconsIcon icon={FileSearchIcon} size={22} className="text-slate-400" />
        <span>{emptyText}</span>
      </div>
    );
  }

  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col.key} style={col.style}>
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr
              key={rowKey(row, idx)}
              className={rowClassName ? rowClassName(row) : undefined}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              style={onRowClick ? { cursor: 'pointer' } : undefined}
            >
              {columns.map((col) => (
                <td key={col.key}>{col.render ? col.render(row) : row[col.key] ?? '—'}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
