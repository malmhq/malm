import {
  Badge,
  Button,
  Card,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ErrorLine,
  ItemRow,
  Section,
} from '@malmhq/design-system';
import { DotsThreeIcon, LockKeyIcon, PlusIcon } from '@phosphor-icons/react';
import { getRouteApi, useRouteContext } from '@tanstack/react-router';
import { useCallback, useMemo, useState } from 'react';

import { ErrorScreen } from '#/components/error-screen';
import { PageLoading } from '#/components/page-container';
import { ViewOnlyChip } from '#/components/settings/settings-group';
import {
  AddSecretDialog,
  DeleteSecretDialog,
  EditSecretDialog,
} from '#/features/settings-secrets/secret-dialogs';
import { useSecrets } from '#/features/settings-secrets/use-secrets';
import type { Secret } from '#/lib/api-client';

type Open = { kind: 'add' } | { kind: 'edit' | 'delete'; secret: Secret } | null;

const RowMenu = ({ secret, onOpen }: { secret: Secret; onOpen: (open: Open) => void }) => {
  const edit = useCallback(() => {
    onOpen({ kind: 'edit', secret });
  }, [onOpen, secret]);
  const remove = useCallback(() => {
    onOpen({ kind: 'delete', secret });
  }, [onOpen, secret]);
  return (
    // Not modal: a modal menu that opens a dialog leaves the page unclickable after it closes.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="surface">
          <DotsThreeIcon aria-hidden /> More
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-58" variant="borderless">
        <DropdownMenuItem inset onSelect={edit}>
          Edit value
        </DropdownMenuItem>
        <DropdownMenuSeparator variant="subtle" />
        <DropdownMenuItem inset onSelect={remove} variant="failure">
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const Tile = ({ className }: { className: string }) => (
  <span
    className={`flex shrink-0 items-center justify-center rounded-lg bg-background text-foreground ${className}`}
  >
    <LockKeyIcon aria-hidden className="size-5" />
  </span>
);

const NoSecrets = () => (
  <div className="flex flex-col items-center gap-3 rounded-xl bg-muted px-6 py-12 text-center">
    <Tile className="size-12" />
    <p className="text-sm font-medium text-foreground">No secrets yet</p>
    <p className="text-xs text-muted-foreground">Trials get them as environment variables.</p>
    <code className="rounded-lg bg-background px-2.5 py-1.5 font-mono text-xs text-foreground-strong">
      malm secrets add NAME
    </code>
  </div>
);

const SecretList = ({
  secrets,
  canManage,
  onOpen,
}: {
  secrets: Secret[];
  canManage: boolean;
  onOpen: (open: Open) => void;
}) =>
  secrets.length === 0 ? (
    <NoSecrets />
  ) : (
    <Card variant="list">
      {secrets.map((secret) => (
        <ItemRow
          description={
            <Badge variant="chip-background">
              <LockKeyIcon aria-hidden />
              Encrypted
            </Badge>
          }
          key={secret.id}
          lead={<Tile className="size-10" />}
          title={<span className="font-mono font-normal">{secret.name}</span>}
        >
          {canManage ? <RowMenu onOpen={onOpen} secret={secret} /> : null}
        </ItemRow>
      ))}
    </Card>
  );

const SecretsBody = ({
  query,
  canManage,
  onOpen,
}: {
  query: ReturnType<typeof useSecrets>['secrets'];
  canManage: boolean;
  onOpen: (open: Open) => void;
}) => {
  // Model and plan keys belong to other tabs; a deleted secret stays behind as disabled.
  const secrets = useMemo(
    () => query.data?.items.filter((item) => item.use === 'trial' && item.status === 'active'),
    [query.data],
  );
  if (secrets !== undefined) {
    return <SecretList canManage={canManage} onOpen={onOpen} secrets={secrets} />;
  }
  return query.isError ? (
    <Section title="Secrets">
      <ErrorScreen error={query.error} retry={query.refetch} part="Secrets" />
    </Section>
  ) : (
    <PageLoading />
  );
};

const SecretDialog = ({
  open,
  name,
  store,
  onClose,
}: {
  name: string | undefined;
  open: Open;
  store: ReturnType<typeof useSecrets>;
  onClose: () => void;
}) => {
  if (open === null) {
    return null;
  }
  if (open.kind === 'add') {
    return <AddSecretDialog initialName={name} onClose={onClose} store={store} />;
  }
  const Dialog = open.kind === 'edit' ? EditSecretDialog : DeleteSecretDialog;
  return <Dialog onClose={onClose} secret={open.secret} store={store} />;
};

const routeApi = getRouteApi('/_authenticated/settings/secrets');

/** The secrets trials get as environment variables. A value is written here and never read back. */
export const SecretsTab = () => {
  const { canManage } = useRouteContext({ from: '/_authenticated/settings' });
  const store = useSecrets();
  // A link from the CLI opens Add secret with its name filled in.
  const { add: linked } = routeApi.useSearch();
  const navigate = routeApi.useNavigate();
  const [open, setOpen] = useState<Open>(() =>
    canManage && linked !== undefined ? { kind: 'add' } : null,
  );
  const add = useCallback(() => {
    setOpen({ kind: 'add' });
  }, []);
  const close = useCallback(() => {
    setOpen(null);
    store.create.reset();
    store.replace.reset();
    void navigate({ search: {}, replace: true });
  }, [store.create, store.replace, navigate]);
  return (
    <Section
      action={
        canManage ? (
          <Button onClick={add} size="sm">
            <PlusIcon aria-hidden /> Add secret
          </Button>
        ) : (
          <ViewOnlyChip />
        )
      }
      title="Secrets"
    >
      {store.remove.error === null ? null : <ErrorLine>{store.remove.error.message}</ErrorLine>}
      <SecretsBody canManage={canManage} onOpen={setOpen} query={store.secrets} />
      <SecretDialog name={linked} onClose={close} open={open} store={store} />
    </Section>
  );
};
