import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/evaluations/')({
  component: () => <h1 className="p-8 text-2xl">Evaluations</h1>,
});
