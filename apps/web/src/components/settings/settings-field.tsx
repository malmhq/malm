import { Input } from '@malmhq/design-system';
import type { ComponentProps } from 'react';
import { useId } from 'react';

/** A labelled input of a settings dialog, with what is wrong with its value under it. */
export const SettingsField = ({
  label,
  error,
  ...input
}: ComponentProps<'input'> & { label: string; error?: string | undefined }) => {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-medium text-foreground" htmlFor={id}>
        {label}
      </label>
      <Input
        {...input}
        aria-describedby={error === undefined ? undefined : `${id}-error`}
        aria-invalid={error !== undefined}
        id={id}
        variant="form"
      />
      {error === undefined ? null : (
        <p className="text-xs text-status-failure" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
};
