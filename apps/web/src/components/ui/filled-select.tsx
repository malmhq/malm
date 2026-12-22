import { OptionSelect } from '@malmhq/design-system';
import type { ComponentProps } from 'react';

/** Figma's filled select (filters): muted fill, muted-foreground 14/18 text, h34, px12. */
export const FilledSelect = ({
  className = '',
  ...props
}: Omit<ComponentProps<typeof OptionSelect>, 'size' | 'variant'> & {
  /** Where the field sits; its trigger fills this box. */
  className?: string;
}) => (
  // The design system lays its own input fill over the trigger in dark; Figma's is plain muted.
  <div
    className={`rounded-md bg-muted text-muted-foreground *:w-full dark:**:data-[slot=select-trigger]:bg-transparent ${className}`}
  >
    <OptionSelect {...props} size="sm" />
  </div>
);
