import React from 'react';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { GlassInput, GlassInputError } from '@/components/liquid-glass/glass-input';
import { FROSTED_WHITE_OPTICS, WhiteGlassSelect } from './FrostedControls';

const EMPTY_SENTINEL = '__HH_EMPTY__';

const HEIGHT_CLASS = {
  sm: 'h-8 text-[13px]',
  md: 'h-10 text-[14px]',
  lg: 'h-12 text-[15px]',
};

export default function FormField({
  label,
  name,
  type = 'text',
  value,
  onChange,
  placeholder,
  required = false,
  disabled = false,
  hint,
  error,
  options,
  rows,
  min,
  max,
  size = 'md',
  glass = false,
  start,
  end,
  clearable = true,
  className = '',
  autoComplete,
}) {
  const id = `field-${name}`;
  const labelNode = label ? (
    <span>
      {label}
      {required && <span className="ml-0.5 text-rose-600">*</span>}
    </span>
  ) : null;

  // Pure bright-white frosted Liquid Glass select matching GlassInput
  if (type === 'select' && glass) {
    const safeOptions = (options || []).map((opt) => ({
      ...opt,
      value: opt.value === '' ? EMPTY_SENTINEL : String(opt.value),
    }));
    const currentValue =
      value === '' || value === null || value === undefined ? EMPTY_SENTINEL : String(value);
    const hasSentinel = safeOptions.some((o) => o.value === EMPTY_SENTINEL);
    const selectValue =
      currentValue === EMPTY_SENTINEL ? (hasSentinel ? EMPTY_SENTINEL : null) : currentValue;

    return (
      <div className={`flex flex-col gap-1 ${className}`}>
        <WhiteGlassSelect
          label={labelNode || name}
          name={name}
          size={size === 'sm' || size === 'md' || size === 'lg' ? size : 'lg'}
          options={safeOptions}
          value={selectValue}
          onValueChange={(next) => {
            if (next === EMPTY_SENTINEL || next === null) {
              onChange?.('');
            } else {
              onChange?.(next);
            }
          }}
          placeholder={placeholder || 'Chọn một mục'}
          disabled={disabled}
        />
        {hint && <span className="text-xs text-slate-500">{hint}</span>}
        {error && <span className="text-xs font-medium text-rose-600">{error}</span>}
      </div>
    );
  }

  // Native select (sleek pill with custom chevron padding for secondary selects)
  if (type === 'select') {
    return (
      <div className={`hh-field ${className}`}>
        {labelNode && (
          <label className="hh-label" htmlFor={id}>
            {labelNode}
          </label>
        )}
        <div className="relative">
          <select
            id={id}
            name={name}
            className={`hh-native-control appearance-none !pr-10 ${HEIGHT_CLASS[size] || HEIGHT_CLASS.md}`}
            value={value ?? ''}
            onChange={(e) => onChange?.(e.target.value)}
            required={required}
            disabled={disabled}
          >
            {(options || []).map((opt) => (
              <option key={opt.value} value={opt.value} disabled={opt.disabled}>
                {opt.label}
              </option>
            ))}
          </select>
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-slate-500"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </div>
        {hint && <span className="text-xs text-slate-500">{hint}</span>}
        {error && <span className="text-xs font-medium text-rose-600">{error}</span>}
      </div>
    );
  }

  // Textarea (per input.md: long multi-line text stays a plain textarea)
  if (type === 'textarea') {
    return (
      <div className={`hh-field ${className}`}>
        {labelNode && (
          <label className="hh-label" htmlFor={id}>
            {labelNode}
          </label>
        )}
        <textarea
          id={id}
          name={name}
          className="hh-native-textarea"
          value={value ?? ''}
          onChange={(e) => onChange?.(e.target.value)}
          placeholder={placeholder}
          required={required}
          disabled={disabled}
          rows={rows}
        />
        {hint && <span className="text-xs text-slate-500">{hint}</span>}
        {error && <span className="text-xs font-medium text-rose-600">{error}</span>}
      </div>
    );
  }

  const isDateOrTime = type === 'date' || type === 'time';
  const resolvedStart = start !== undefined ? start : undefined;
  const resolvedClearable = isDateOrTime ? false : clearable && !disabled;

  // Text / Email / Password / Search / Tel / Date / Time / Number -> Liquid GlassInput
  return (
    <Field name={name} invalid={Boolean(error)} className={`hh-field relative ${className}`}>
      {labelNode && <FieldLabel className="hh-label">{labelNode}</FieldLabel>}
      <GlassInput
        id={id}
        name={name}
        type={type}
        size={size}
        tint={0.95}
        optics={FROSTED_WHITE_OPTICS}
        value={value ?? ''}
        onValueChange={(next) => onChange?.(next)}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        min={min}
        max={max}
        clearable={resolvedClearable}
        clearLabel="Xóa"
        start={resolvedStart}
        end={end}
        autoComplete={autoComplete}
        className="!w-full"
      />
      <div className="pointer-events-none absolute inset-x-0 top-full z-20 mt-1">
        <GlassInputError match="valueMissing">Vui lòng nhập thông tin này.</GlassInputError>
        <GlassInputError match="typeMismatch">Định dạng dữ liệu chưa hợp lệ.</GlassInputError>
        {error && <GlassInputError match={true}>{error}</GlassInputError>}
      </div>
      {hint && <span className="text-xs text-slate-500">{hint}</span>}
    </Field>
  );
}
