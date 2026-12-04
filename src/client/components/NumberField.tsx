import { useId } from "react";

/** Millimetre input with a tabular face. Keeps text while typing; parent parses. */
export function NumberField({
  label,
  value,
  onChange,
  onEnter,
  unit = "mm",
  min,
  max,
  step = "any",
  testId,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  onEnter?: () => void;
  unit?: string;
  min?: number;
  max?: number;
  step?: number | "any";
  testId?: string;
}) {
  const id = useId();
  const n = Number(value);
  const invalid = value.trim() === "" || !Number.isFinite(n) || (min !== undefined && n < min) || (max !== undefined && n > max);
  return (
    <div className={`num-field${invalid ? " is-invalid" : ""}`}>
      <label htmlFor={id}>{label}</label>
      <div className="num-input">
        <input
          id={id}
          type="number"
          inputMode="decimal"
          step={step}
          min={min}
          max={max}
          value={value}
          aria-invalid={invalid}
          data-testid={testId}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && onEnter) {
              e.preventDefault();
              onEnter();
            }
          }}
        />
        <span className="unit" aria-hidden="true">
          {unit}
        </span>
      </div>
    </div>
  );
}

export const fmt = (v: number) => String(Math.round(v * 1000) / 1000);
export const parse = (v: string) => (v.trim() === "" ? NaN : Number(v));
/** True when two field texts mean the same number ("10" and "10.0"), so retyping a value is not an edit. */
export const sameNum = (a: string, b: string) => a === b || parse(a) === parse(b);
export const inRange = (n: number, lo: number, hi: number) => Number.isFinite(n) && n >= lo && n <= hi;
