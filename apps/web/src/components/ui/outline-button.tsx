import { buttonVariants } from '@malmhq/design-system';
import type { ComponentProps } from 'react';

/** Figma's outline button: the outline look, with the lighter fill and input border in dark mode. */
export const OutlineButton = ({ className, ...props }: ComponentProps<'button'>) => (
  // eslint-disable-next-line eslint-js/no-restricted-syntax -- design system 0.4.0 has no outline button with Figma's dark fill; remove with 0.5.0.
  <button
    className={buttonVariants({
      variant: 'outline',
      class: `dark:bg-muted-hover dark:border-input ${className ?? ''}`,
    })}
    type="button"
    {...props}
  />
);
