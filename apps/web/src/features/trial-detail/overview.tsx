import { Badge, Card, CardContent, CardHeader } from '@malmhq/design-system';
import type { Check, ResultTrial } from '#/features/trial-detail/trial-data';
import { trialDuration, verdictOrder } from '#/features/trial-detail/trial-data';

const badgeVariant = {
  failed: 'destructive',
  ungradable: 'warning',
  pending: 'secondary',
  passed: 'success',
} as const;

export const Overview = ({ trial, checks }: { trial: ResultTrial; checks: Check[] }) => (
  <div className="flex flex-col gap-6">
    <Card>
      <CardHeader>Time</CardHeader>
      <CardContent>
        <p className="text-2xl">{trialDuration(trial) ?? 'Not finished'}</p>
      </CardContent>
    </Card>
    {verdictOrder.map((verdict) => {
      const group = checks.filter((check) => check.verdict === verdict);
      return group.length === 0 ? null : (
        <section key={verdict} aria-label={verdict} className="flex flex-col gap-3">
          <h2 className="text-lg capitalize">
            {verdict} ({group.length})
          </h2>
          {group.map((check) => (
            <Card key={check.id}>
              <CardContent>
                <div className="flex items-center gap-2">
                  <span className="font-medium">{check.name}</span>
                  <Badge variant={badgeVariant[verdict]}>{verdict}</Badge>
                  {check.limit === null ? null : <Badge variant="outline">{check.limit}</Badge>}
                </div>
                {check.explanation === null ? null : (
                  <p className="text-muted-foreground">{check.explanation}</p>
                )}
              </CardContent>
            </Card>
          ))}
        </section>
      );
    })}
  </div>
);
