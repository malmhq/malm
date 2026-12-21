import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_authenticated/')({
  component: () => <h1 className="p-8 text-2xl">Malm</h1>,
});
