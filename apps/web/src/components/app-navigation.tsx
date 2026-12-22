import { Button, MalmLogo } from '@malmhq/design-system';
import {
  FlaskIcon,
  ListIcon,
  MoonIcon,
  PlayIcon,
  SignOutIcon,
  SunIcon,
  XIcon,
} from '@phosphor-icons/react';
import { Link } from '@tanstack/react-router';
// eslint-disable-next-line no-restricted-imports -- design system 0.4.0 has no theme hook; remove with 0.5.0.
import { useTheme } from 'next-themes';
import { useCallback, useState } from 'react';

import { InitialsAvatar } from '#/components/initials-avatar';

interface AppNavigationProps {
  organizationName: string | undefined;
  userEmail: string | undefined;
  onSignOut: () => void;
}

const itemClass = 'flex h-8 items-center gap-2 rounded-md px-3 text-sm';

const activeProps = {
  className: 'bg-primary font-medium text-primary-foreground',
};

const inactiveProps = { className: 'text-sidebar-foreground' };

const Brand = ({ organizationName }: Pick<AppNavigationProps, 'organizationName'>) => (
  <div className="flex items-center gap-2">
    <span className="flex size-8 items-center justify-center">
      <MalmLogo variant="symbol" size={24} />
    </span>
    <span className="text-sm font-medium text-sidebar-foreground">{organizationName}</span>
  </div>
);

const items = [
  { to: '/evaluations', label: 'Evaluations', Icon: FlaskIcon },
  { to: '/executions', label: 'Executions', Icon: PlayIcon },
] as const;

// Members and Settings are not built yet, so they have no item here.
const Items = ({ onNavigate }: { onNavigate: () => void }) => (
  <nav aria-label="Main" className="flex flex-col gap-1 p-4">
    {items.map(({ to, label, Icon }) => (
      <Link
        key={to}
        to={to}
        onClick={onNavigate}
        className={itemClass}
        activeProps={activeProps}
        inactiveProps={inactiveProps}
      >
        <Icon size={16} />
        {label}
      </Link>
    ))}
  </nav>
);

const Account = ({ userEmail, onSignOut }: Pick<AppNavigationProps, 'userEmail' | 'onSignOut'>) => {
  const { resolvedTheme, setTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const switchTheme = useCallback(() => {
    setTheme(isDark ? 'light' : 'dark');
  }, [isDark, setTheme]);
  return (
    <div className="mt-auto p-4">
      <div className="flex items-center gap-2 p-2">
        <InitialsAvatar
          email={userEmail}
          className="bg-muted text-sm! font-normal! text-muted-foreground"
        />
        <span className="min-w-0 flex-1 truncate text-sm text-sidebar-foreground">{userEmail}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          onClick={switchTheme}
        >
          {isDark ? <SunIcon size={16} /> : <MoonIcon size={16} />}
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Sign out" onClick={onSignOut}>
          <SignOutIcon size={16} />
        </Button>
      </div>
    </div>
  );
};

/** The one navigation: a sidebar from the md breakpoint up, a full-screen menu below it. */
export const AppNavigation = (props: AppNavigationProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const toggle = useCallback(() => {
    setIsOpen((open) => !open);
  }, []);
  const close = useCallback(() => {
    setIsOpen(false);
  }, []);
  const toggleButton = (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={isOpen ? 'Close menu' : 'Open menu'}
      aria-expanded={isOpen}
      onClick={toggle}
    >
      {isOpen ? <XIcon size={16} /> : <ListIcon size={16} />}
    </Button>
  );
  return (
    <>
      <aside className="hidden w-63.75 shrink-0 flex-col md:flex">
        <div className="p-6">
          <Brand organizationName={props.organizationName} />
        </div>
        <Items onNavigate={close} />
        <Account userEmail={props.userEmail} onSignOut={props.onSignOut} />
      </aside>
      <header className="flex items-center justify-between border-b border-sidebar-border bg-background py-3 pr-2 pl-4 md:hidden">
        <Brand organizationName={props.organizationName} />
        {toggleButton}
      </header>
      {isOpen ? (
        <div className="fixed inset-0 z-50 flex flex-col bg-background md:hidden">
          <div className="flex h-14 items-center justify-between pr-2 pl-4">
            <Brand organizationName={props.organizationName} />
            {toggleButton}
          </div>
          <Items onNavigate={close} />
          <Account userEmail={props.userEmail} onSignOut={props.onSignOut} />
        </div>
      ) : null}
    </>
  );
};
