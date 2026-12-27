import { createFileRoute } from '@tanstack/react-router';

import { SigningIn, signInFromFragment } from '#/features/local-sign-in/local-sign-in';

export const Route = createFileRoute('/local-sign-in')({
  // Not awaited: the line shows while the token is traded, and the page then leaves.
  loader: ({ context }) => {
    void signInFromFragment(context.apiAddress);
  },
  component: SigningIn,
});
