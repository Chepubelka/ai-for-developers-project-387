import type { InputHTMLAttributes } from "react";

type FieldProps = {
  error?: string;
  id: string;
  label: string;
  name: string;
  type?: "number" | "text";
} & Pick<
  InputHTMLAttributes<HTMLInputElement>,
  "max" | "maxLength" | "min" | "pattern" | "placeholder" | "required" | "step"
>;

export default function Field({
  error,
  id,
  label,
  name,
  type = "text",
  ...inputProps
}: FieldProps) {
  const errorID = `${id}-error`;
  return (
    <label className="block space-y-2 text-sm font-medium" htmlFor={id}>
      {label}
      <input
        aria-describedby={error ? errorID : undefined}
        aria-invalid={Boolean(error)}
        className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm font-normal outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
        id={id}
        name={name}
        type={type}
        {...inputProps}
      />
      <FieldError error={error} id={errorID} />
    </label>
  );
}

export function FieldError({ error, id }: { error?: string; id: string }) {
  return error ? (
    <span className="block text-xs font-normal text-destructive" id={id}>
      {error}
    </span>
  ) : null;
}
