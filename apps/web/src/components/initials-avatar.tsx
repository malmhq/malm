import { cn } from '@malmhq/design-system';

const whitespace = /\s+/u;

const nameInitials = (name: string) => {
  const words = name.trim().split(whitespace);
  const [first = ''] = words;
  const last = words.length > 1 ? (words.at(-1) ?? '') : first.slice(1);
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
};

/** A round badge with the initials of a name, or the first two letters of an email when the person has no name; the one initials rule for the app. */
export const InitialsAvatar = ({
  email,
  name,
  className,
}: {
  email: string | undefined;
  name?: string | undefined;
  className: string;
}) => (
  <span
    aria-hidden
    className={cn(
      'flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-medium',
      className,
    )}
  >
    {name !== undefined && name.trim() !== ''
      ? nameInitials(name)
      : email?.slice(0, 2).toUpperCase()}
  </span>
);
