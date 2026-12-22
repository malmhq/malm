import { OptionSelect } from '@malmhq/design-system';
import type { ComponentProps } from 'react';

/** Figma's filled select (filters): muted fill, muted-foreground 14/18 text, h34, px12. */
export const FilledSelect = (
  props: Omit<ComponentProps<typeof OptionSelect>, 'size' | 'variant'>,
) => (
  <div className="rounded-md bg-muted text-muted-foreground">
    <OptionSelect {...props} size="sm" />
  </div>
);
