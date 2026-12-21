import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/sign-in')({
  component: () => <h1 className="p-8 text-2xl">Sign in</h1>,
});
