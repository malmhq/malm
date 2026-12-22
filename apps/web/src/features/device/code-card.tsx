import { Button, InputGroup, InputGroupInput } from '@malmhq/design-system';
import { useRouter } from '@tanstack/react-router';
import type { SubmitEvent } from 'react';
import { useCallback } from 'react';

import { AuthCard } from '#/components/auth/auth-page';
import { formText } from '#/lib/format';
import { normalizeCode } from '#/features/device/device-code';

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
    <AuthCard title="Authorize Malm CLI" description="Enter the code from your terminal." roomy>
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
        <Button size="lg" type="submit">
          Continue
        </Button>
      </form>
    </AuthCard>
  );
};
