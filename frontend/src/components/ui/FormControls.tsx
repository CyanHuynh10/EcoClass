import type { InputHTMLAttributes, SelectHTMLAttributes } from 'react';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
}

export function Input({
  label,
  hint,
  error,
  id,
  className = '',
  ...rest
}: InputProps) {
  const inputId = id ?? (label ? `input-${label.toLowerCase().replace(/\s+/g, '-')}` : undefined);

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={inputId} className="font-heading text-xs font-bold uppercase tracking-wide text-[#18382E]">
          {label}
        </label>
      )}
      <input
        id={inputId}
        aria-invalid={Boolean(error)}
        className={`w-full rounded-md border-2 border-[#141A17] bg-[#FFFFFF] px-3 py-2 text-sm text-[#141A17] placeholder:text-[#18382E]/50 shadow-[2px_2px_0px_#141A17] disabled:bg-[#DCE7E0] disabled:opacity-70 disabled:cursor-not-allowed ${
          error ? 'border-[#7F1D1D] bg-[#FEE2E2]/40' : ''
        } ${className}`}
        {...rest}
      />
      {error ? (
        <p className="text-xs font-semibold text-[#7F1D1D]" role="alert">
          {error}
        </p>
      ) : (
        hint && <p className="text-xs text-[#18382E]/80">{hint}</p>
      )}
    </div>
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  options: readonly SelectOption[];
}

export function Select({
  label,
  options,
  id,
  className = '',
  ...rest
}: SelectProps) {
  const selectId = id ?? (label ? `select-${label.toLowerCase().replace(/\s+/g, '-')}` : undefined);

  return (
    <div className="flex flex-col gap-1">
      {label && (
        <label htmlFor={selectId} className="font-heading text-xs font-bold uppercase tracking-wide text-[#18382E]">
          {label}
        </label>
      )}
      <select
        id={selectId}
        className={`rounded-md border-2 border-[#141A17] bg-[#FFFFFF] px-3 py-1.5 text-sm font-medium text-[#141A17] shadow-[2px_2px_0px_#141A17] cursor-pointer disabled:bg-[#DCE7E0] disabled:cursor-not-allowed ${className}`}
        {...rest}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}
