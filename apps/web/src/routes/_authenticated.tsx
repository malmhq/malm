import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated')({
  beforeLoad: async ({ context }) => {
    const { data: session } = await context.authClient.getSession();
    if (session === null) {
      throw redirect({ to: '/sign-in' });
    }
  },
  component: Outlet,
});
