import { Card, CardContent, CardHeader, MalmLogo } from '@malmhq/design-system';
import type { ReactNode } from 'react';

interface SignInShellProps {
  title: string;
  description: ReactNode;
  children: ReactNode;
}

/** The centered logo and card every sign-in step shares. */
export const SignInShell = ({ title, description, children }: SignInShellProps) => (
  <Card className="w-full max-w-sm">
    <CardHeader>
      <MalmLogo size={32} />
      <h1 className="text-foreground pt-4 text-2xl font-medium">{title}</h1>
      <p className="text-muted-foreground text-sm">{description}</p>
    </CardHeader>
    <CardContent>
      <div className="flex flex-col gap-6">{children}</div>
    </CardContent>
  </Card>
);
