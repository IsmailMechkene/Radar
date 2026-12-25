import { useId, type ReactNode } from 'react';

/** A labelled form field in a drawer or sheet; `children` gets the id for its control. */
export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-footnote font-semibold text-fg-2">
        {label}
      </label>
      {children(id)}
      {hint && <div className="text-caption text-fg-3">{hint}</div>}
    </div>
  );
}
