import { MagnifyingGlassIcon } from '@phosphor-icons/react';
import type { ComponentProps } from 'react';

/** The filled search field Figma draws: muted-subtle fill, no border, 36px tall, 6px radius. */
export const SearchInput = ({
  label,
  ...props
}: Omit<ComponentProps<'input'>, 'aria-label' | 'type'> & { label: string }) => (
  <label className="bg-muted-subtle focus-within:ring-ring/50 flex h-9 items-center gap-2 rounded-md px-3 focus-within:ring-3">
    <MagnifyingGlassIcon aria-hidden className="text-muted-foreground size-4 shrink-0" />
    <input
      aria-label={label}
      className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
      placeholder={label}
      type="search"
      {...props}
    />
  </label>
);
