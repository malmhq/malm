import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  cn,
  useTheme,
} from '@malmhq/design-system';
import {
  FlaskIcon,
  GearIcon,
  ListIcon,
  MoonIcon,
  SignOutIcon,
  SunIcon,
  XIcon,
} from '@phosphor-icons/react';
import { Link, useMatchRoute } from '@tanstack/react-router';
import { useCallback, useState } from 'react';

import { InitialsAvatar } from '#/components/initials-avatar';
import { OrganizationLogo } from '#/components/settings/organization-logo';

interface AppNavigationProps {
  organizationName: string | undefined;
  logoUrl: string | undefined;
  userName: string | undefined;
  userEmail: string | undefined;
  onSignOut: () => void;
}

const itemClass = 'flex h-8 items-center gap-2 rounded-md px-3 text-sm';
// Figma sets menu text 1px above the icon's centre line.
const itemTextClass = 'relative -top-px';

const stateClass = (selected: boolean) =>
  cn(
    itemClass,
    selected ? 'bg-primary font-medium text-primary-foreground' : 'text-sidebar-foreground',
  );

const Brand = ({
  organizationName,
  logoUrl,
}: Pick<AppNavigationProps, 'organizationName' | 'logoUrl'>) => (
  <div className="flex items-center gap-2">
    <span className="flex size-8 items-center justify-center">
      <OrganizationLogo url={logoUrl} />
    </span>
    <span className="text-sm font-medium text-sidebar-foreground">{organizationName}</span>
  </div>
);

const Items = ({ onNavigate }: { onNavigate: () => void }) => {
  const matchRoute = useMatchRoute();
  const isUnder = (to: '/evaluations' | '/executions' | '/settings') =>
    matchRoute({ to, fuzzy: true }) !== false;
  // The executions list and everything under it is a tab of Evaluations.
  const evaluations = isUnder('/evaluations') || isUnder('/executions');
  const settings = isUnder('/settings');
  return (
    <nav aria-label="Main" className="flex flex-col gap-1 p-4">
      <Link
        to="/evaluations"
        onClick={onNavigate}
        aria-current={evaluations ? 'page' : undefined}
        className={stateClass(evaluations)}
      >
        <FlaskIcon size={16} />
        <span className={itemTextClass}>Evaluations</span>
      </Link>
      <p className="mt-4 flex h-8 items-center px-2 text-xs font-medium text-muted-foreground">
        <span className="relative top-px">Organization</span>
      </p>
      <Link
        to="/settings"
        onClick={onNavigate}
        aria-current={settings ? 'page' : undefined}
        // Figma's Settings frames draw the selected item in regular weight.
        className={cn(stateClass(settings), 'font-normal')}
      >
        <GearIcon size={16} />
        <span className={itemTextClass}>Settings</span>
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
          <Brand organizationName={props.organizationName} logoUrl={props.logoUrl} />
        </div>
        <Items onNavigate={close} />
        {account}
      </aside>
      <header className="flex items-center justify-between bg-background py-3 pr-2 pl-4 md:hidden">
        <Brand organizationName={props.organizationName} logoUrl={props.logoUrl} />
        {toggleButton}
      </header>
      {isOpen ? (
        <div className="fixed inset-0 z-50 flex flex-col bg-background md:hidden">
          <div className="flex h-14 items-center justify-between pr-2 pl-4">
            <Brand organizationName={props.organizationName} logoUrl={props.logoUrl} />
            {toggleButton}
          </div>
          <Items onNavigate={close} />
          {account}
        </div>
      ) : null}
    </>
  );
};
