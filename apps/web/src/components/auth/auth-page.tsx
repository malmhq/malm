import { AuthLogo } from '#/components/auth/auth-logo';
import type { ReactNode } from 'react';

/** The centered page with the logo that every signed-out screen sits in. */
export const AuthPage = ({ children }: { children: ReactNode }) => (
  <main className="flex min-h-screen flex-col items-center gap-6 bg-background px-4 pt-28">
    <AuthLogo />
    {children}
  </main>
);
