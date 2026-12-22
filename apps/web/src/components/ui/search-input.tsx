import { MagnifyingGlassIcon } from '@phosphor-icons/react';
import type { ComponentProps } from 'react';

/** The filled search field Figma draws: muted-subtle fill, no border, 36px tall, 6px radius. */
export const SearchInput = ({
  label,
  ...props
}: Omit<ComponentProps<'input'>, 'aria-label' | 'type'> & { label: string }) => (
  <label className="flex h-9 items-center gap-2 rounded-md bg-muted-subtle px-3 focus-within:ring-3 focus-within:ring-ring/50">
    <MagnifyingGlassIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    <input
      aria-label={label}
      className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      placeholder={label}
      type="search"
      {...props}
    />
  </label>
);
