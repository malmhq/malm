import { createFileRoute } from '@tanstack/react-router';

import { ResetPassword } from '#/features/reset-password/reset-password';

export const Route = createFileRoute('/reset-password')({
  component: ResetPassword,
});
