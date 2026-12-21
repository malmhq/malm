import { RouteTabs } from '#/components/route-tabs';

const tabs = [
  { to: '/executions', label: 'Executions' },
  { to: '/evaluations', label: 'Evaluations' },
] as const;

/** The title, subtitle and Executions | Evaluations tabs shared by both list pages. */
export const EvaluationsPageHeader = () => (
  <>
    <div>
      <h1 className="text-2xl font-medium">Evaluations</h1>
      <p className="text-muted-foreground mt-1 text-sm">
        Executions record each time an evaluation was started. Evaluations define what to test.
      </p>
    </div>
    <RouteTabs tabs={tabs} />
  </>
);
