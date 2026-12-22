import { buttonVariants } from '@malmhq/design-system';
import type { ComponentProps } from 'react';

/** Figma's outline button: the outline look, with the lighter fill and input border in dark mode. */
export const OutlineButton = ({ className, ...props }: ComponentProps<'button'>) => (
  <button
    className={buttonVariants({
      variant: 'outline',
      class: `dark:bg-muted-hover dark:border-input ${className ?? ''}`,
    })}
    type="button"
    {...props}
  />
);
