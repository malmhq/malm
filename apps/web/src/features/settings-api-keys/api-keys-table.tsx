import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@malmhq/design-system';
import { DotsThreeIcon, KeyIcon } from '@phosphor-icons/react';
import { useCallback } from 'react';

import { SettingsCard } from '#/components/settings/settings-group';
import type { ApiKey } from '#/features/settings-api-keys/api-keys';
import { lastUsed } from '#/features/settings-api-keys/last-used';

const rowClass = 'flex items-center gap-4 bg-muted px-5';
const nameClass = 'min-w-0 flex-1 truncate text-left';
const keyClass = 'w-29 shrink-0 truncate text-left md:w-45';
const creatorClass = 'hidden w-30 shrink-0 truncate text-left md:block';
const usedClass = 'hidden w-35 shrink-0 truncate text-left md:block';
const actionsClass = 'flex w-6 shrink-0 justify-center';

const RowMenu = ({ apiKey, onRevoke }: { apiKey: ApiKey; onRevoke: (key: ApiKey) => void }) => {
  const revoke = useCallback(() => {
    onRevoke(apiKey);
  }, [apiKey, onRevoke]);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={`Actions for ${apiKey.name}`}>
          <DotsThreeIcon aria-hidden className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={revoke}>Revoke</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export const NoApiKeys = () => (
  <div className="flex flex-col items-center gap-3 rounded-xl bg-muted px-6 py-12">
    <span className="flex size-12 items-center justify-center rounded-inset bg-background">
      <KeyIcon aria-hidden className="size-5" />
    </span>
    <p className="text-sm font-medium text-foreground">No API keys yet</p>
  </div>
);

/** The keys, newest first. Without `onRevoke` (a member) there is no actions column. */
export const ApiKeysTable = ({
  keys,
  onRevoke,
}: {
  keys: ApiKey[];
  onRevoke?: ((key: ApiKey) => void) | undefined;
}) => (
  <SettingsCard>
    <table className="contents">
      <thead className="contents">
        <tr className={`${rowClass} py-2.5 text-xs text-muted-foreground`}>
          <th className={`${nameClass} font-normal`}>Name</th>
          <th className={`${keyClass} font-normal`}>Key</th>
          <th className={`${creatorClass} font-normal`}>Created by</th>
          <th className={`${usedClass} font-normal`}>Last used</th>
          {onRevoke === undefined ? null : (
            <th aria-label="Actions" className={`${actionsClass} h-5`} />
          )}
        </tr>
      </thead>
      <tbody className="contents">
        {keys.map((key) => (
          <tr className={`${rowClass} py-3.5 text-sm`} key={key.id}>
            <td className={`${nameClass} font-medium text-foreground`}>{key.name}</td>
            <td className={`${keyClass} font-mono text-foreground`}>{key.start}…</td>
            <td className={`${creatorClass} text-muted-foreground`}>{key.created_by}</td>
            <td className={`${usedClass} text-muted-foreground`}>{lastUsed(key.last_used_at)}</td>
            {onRevoke === undefined ? null : (
              <td className={`${actionsClass} -my-0.5`}>
                <RowMenu apiKey={key} onRevoke={onRevoke} />
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  </SettingsCard>
);
