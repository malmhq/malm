/** A round badge with the first two letters of an email; the one initials rule for the app. */
export const InitialsAvatar = ({
  email,
  className,
}: {
  email: string | undefined;
  className: string;
}) => (
  <span
    aria-hidden
    className={`${className} flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-medium`}
  >
    {email?.slice(0, 2).toUpperCase()}
  </span>
);
