import type { ComponentProps } from 'react';

/** A form field input as Figma draws it: background fill, 1px border, 36px high, 16px text. */
export const FormInput = (props: ComponentProps<'input'>) => (
  <input
    {...props}
    className="bg-background border-border text-foreground placeholder:text-muted-foreground h-9 w-full rounded-md border px-3 py-1 text-base"
  />
);
