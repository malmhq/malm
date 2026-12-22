import {
  Button,
  Card,
  CardContent,
  CardHeader,
  InputGroup,
  InputGroupInput,
} from '@malmhq/design-system';
import { useRouter } from '@tanstack/react-router';
import type { SubmitEvent } from 'react';
import { useCallback } from 'react';

import { formText } from '#/lib/format';
import { normalizeCode } from '#/features/device/device-code';
import { CODE_LIFETIME_MINUTES } from '#/features/device/status-card';

/** Shown when the page opens without a code: the user types the one the terminal printed. */
export const CodeCard = () => {
  const router = useRouter();
  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      const code = normalizeCode(formText(new FormData(event.currentTarget), 'user_code'));
      void router.navigate({
        href: `/device?${new URLSearchParams({ user_code: code })}`,
      });
    },
    [router],
  );
  return (
    <Card className="w-full max-w-100">
      <CardHeader>
        <div className="flex flex-col gap-1.5">
          <h1 className="text-2xl font-medium">Authorize Malm CLI</h1>
          <p className="text-sm text-muted-foreground">
            Enter the code from your terminal. It lasts {CODE_LIFETIME_MINUTES} minutes.
          </p>
        </div>
      </CardHeader>
      <CardContent>
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <InputGroup>
            <InputGroupInput
              aria-label="Code"
              autoCapitalize="characters"
              autoComplete="one-time-code"
              name="user_code"
              required
              spellCheck={false}
            />
          </InputGroup>
          <Button type="submit">Continue</Button>
        </form>
      </CardContent>
    </Card>
  );
};
