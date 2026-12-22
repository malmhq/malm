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
  <div className={`rounded-md bg-muted text-muted-foreground *:w-full ${className}`}>
    <OptionSelect {...props} size="sm" />
  </div>
);
