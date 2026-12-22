import { OptionSelect } from '@malmhq/design-system';
import type { ComponentProps } from 'react';

/** Figma's filter select: muted fill, muted-foreground 14/18 text, h34, px12. */
export const TimeRangeSelect = (
  props: Omit<ComponentProps<typeof OptionSelect>, 'size' | 'variant'>,
) => (
  <div className="bg-muted text-muted-foreground rounded-md">
    <OptionSelect {...props} size="sm" />
  </div>
);
