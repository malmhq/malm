import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/executions/$execution/trials/$trial/reviews')(
  {
    component: () => null,
  },
);
