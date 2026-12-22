import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  MalmLogo,
  cn,
} from '@malmhq/design-system';
import { FlaskIcon, ListIcon, MoonIcon, SignOutIcon, SunIcon, XIcon } from '@phosphor-icons/react';
import { Link, useMatchRoute } from '@tanstack/react-router';
// eslint-disable-next-line no-restricted-imports -- design system 0.4.0 has no theme hook; remove with 0.5.0.
import { useTheme } from 'next-themes';
import { useCallback, useState } from 'react';

import { InitialsAvatar } from '#/components/initials-avatar';

interface AppNavigationProps {
  organizationName: string | undefined;
  userName: string | undefined;
  userEmail: string | undefined;
  onSignOut: () => void;
}

const itemClass = 'flex h-8 items-center gap-2 rounded-md px-3 text-sm';

const Brand = ({ organizationName }: Pick<AppNavigationProps, 'organizationName'>) => (
  <div className="flex items-center gap-2">
    <span className="flex size-8 items-center justify-center">
      <MalmLogo variant="symbol" size={24} />
    </span>
    <span className="text-sm font-medium text-sidebar-foreground">{organizationName}</span>
  </div>
);

// Members and Settings are not built yet, so they have no item here.
const Items = ({ onNavigate }: { onNavigate: () => void }) => {
  const matchRoute = useMatchRoute();
  // The executions list and everything under it is a tab of Evaluations.
  const selected = ['/evaluations', '/executions'].some(
    (to) => matchRoute({ to, fuzzy: true }) !== false,
  );
  return (
    <nav aria-label="Main" className="flex flex-col gap-1 p-4">
      <Link
        to="/evaluations"
        onClick={onNavigate}
        aria-current={selected ? 'page' : undefined}
        className={cn(
          itemClass,
          selected ? 'bg-primary font-medium text-primary-foreground' : 'text-sidebar-foreground',
        )}
      >
        <FlaskIcon size={16} />
        Evaluations
      </Link>
    </nav>
  );
};

type AccountProps = Pick<AppNavigationProps, 'userName' | 'userEmail' | 'onSignOut'>;

// Figma draws only the avatar and name; the email, theme and sign out are in the menu behind them.
const Account = ({ userName, userEmail, onSignOut }: AccountProps) => {
  const { resolvedTheme, setTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const switchTheme = useCallback(() => {
    setTheme(isDark ? 'light' : 'dark');
  }, [isDark, setTheme]);
  // Accounts made with an emailed code have no name.
  const shownName = userName === undefined || userName.trim() === '' ? userEmail : userName;
  return (
    <div className="mt-auto flex flex-col p-4">
      <DropdownMenu>
        <DropdownMenuTrigger>
          <div className="flex items-center gap-2 p-2 text-left">
            <InitialsAvatar
              email={userEmail}
              name={userName}
              className="bg-muted text-sm! font-normal! text-muted-foreground"
            />
            <span className="min-w-0 flex-1 truncate text-sm text-sidebar-foreground">
              {shownName}
            </span>
          </div>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start">
          <p className="px-2 py-1.5 text-sm text-muted-foreground">{userEmail}</p>
          <DropdownMenuItem onSelect={switchTheme}>
            {isDark ? <SunIcon size={16} /> : <MoonIcon size={16} />}
            {isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onSignOut}>
            <SignOutIcon size={16} />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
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
  const account = (
    <Account userName={props.userName} userEmail={props.userEmail} onSignOut={props.onSignOut} />
  );
  return (
    <>
      <aside className="hidden w-63.75 shrink-0 flex-col md:flex">
        <div className="p-6">
          <Brand organizationName={props.organizationName} />
        </div>
        <Items onNavigate={close} />
        {account}
      </aside>
      <header className="flex items-center justify-between bg-background py-3 pr-2 pl-4 md:hidden">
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
          {account}
        </div>
      ) : null}
    </>
  );
};
