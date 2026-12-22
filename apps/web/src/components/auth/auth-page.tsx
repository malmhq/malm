import { AuthLogo } from '#/components/auth/auth-logo';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@malmhq/design-system';
import type { ReactNode } from 'react';

/** The centered page with the logo that every signed-out screen sits in. */
export const AuthPage = ({ children }: { children: ReactNode }) => (
  <main className="flex min-h-screen flex-col items-center gap-6 bg-background px-4 pt-28">
    <AuthLogo />
    {children}
  </main>
);

/**
 * The one card on an AuthPage. Title and description sit 4 apart, or 6 when `roomy`.
 * `className` only sets the width.
 */
export const AuthCard = ({
  title,
  description,
  icon,
  roomy = false,
  className = 'max-w-100',
  children,
}: {
  title: string;
  description?: string | undefined;
  icon?: ReactNode;
  roomy?: boolean;
  className?: string;
  children?: ReactNode;
}) => (
  <Card className={`w-full ${className}`} variant="panel">
    <CardHeader spacing={roomy ? 'snug' : 'tight'}>
      <CardTitle icon={icon} variant="heading">
        <h1>{title}</h1>
      </CardTitle>
      {description === undefined ? null : <CardDescription>{description}</CardDescription>}
    </CardHeader>
    {children === undefined ? null : (
      <CardContent>
        <div className="flex flex-col gap-6">{children}</div>
      </CardContent>
    )}
  </Card>
);
