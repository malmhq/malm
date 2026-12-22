import { cn } from '@malmhq/design-system';
import type { ComponentProps } from 'react';

/** A form field input as Figma draws it: background fill, 1px border, 36px high, 16px text. */
export const FormInput = ({ className, ...props }: ComponentProps<'input'>) => (
  // eslint-disable-next-line eslint-js/no-restricted-syntax -- design system 0.4.0 has no input in Figma's form style; remove with 0.5.0.
  <input
    {...props}
    className={cn(
      'h-9 w-full rounded-md border border-border bg-background px-3 py-1 text-base text-foreground placeholder:text-muted-foreground aria-invalid:border-destructive',
      className,
    )}
  />
);
