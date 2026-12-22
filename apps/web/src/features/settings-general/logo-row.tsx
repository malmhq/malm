import {
  Button,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@malmhq/design-system';
import { UploadSimpleIcon } from '@phosphor-icons/react';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import type { ChangeEvent } from 'react';
import { useCallback, useRef } from 'react';
import { z } from 'zod';

import { OrganizationLogo } from '#/components/settings/organization-logo';
import { OnCardFill, SettingsItemRow } from '#/components/settings/settings-group';
import { FormInput } from '#/components/ui/form-input';
import { errorMessage } from '#/lib/error-message';

const UploadButton = ({
  disabled,
  handleFile,
}: {
  disabled: boolean;
  handleFile: (file: File) => void;
}) => {
  const input = useRef<HTMLInputElement>(null);
  const open = useCallback(() => {
    input.current?.click();
  }, []);
  const pick = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      // Cleared, so choosing the same file again after a failure still uploads it.
      event.target.value = '';
      if (file !== undefined) {
        handleFile(file);
      }
    },
    [handleFile],
  );
  return (
    <>
      <FormInput
        ref={input}
        type="file"
        accept="image/png,image/svg+xml"
        aria-label="Logo file"
        className="hidden"
        onChange={pick}
      />
      <TooltipProvider>
        <Tooltip>
          <OnCardFill>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="sm" disabled={disabled} onClick={open}>
                <UploadSimpleIcon aria-hidden />
                Upload
              </Button>
            </TooltipTrigger>
          </OnCardFill>
          <TooltipContent side="top" collisionPadding={12}>
            PNG or SVG, up to 2 MB
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </>
  );
};

/** The logo and, for whoever manages the organization, its upload. */
export const LogoRow = ({
  uploadUrl,
  logoUrl,
}: {
  /** Unset for a member, who only sees the logo. */
  uploadUrl: string | undefined;
  logoUrl: string | undefined;
}) => {
  const router = useRouter();
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const response = await fetch(uploadUrl ?? '', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'content-type': 'application/octet-stream' },
        body: file,
      });
      if (!response.ok) {
        throw new Error(errorMessage(z.looseObject({}).parse(await response.json())));
      }
      await router.invalidate();
    },
  });
  return (
    <>
      <SettingsItemRow
        lead={
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-background">
            <OrganizationLogo url={logoUrl} />
          </span>
        }
        title="Logo"
      >
        {uploadUrl === undefined ? null : (
          <UploadButton disabled={upload.isPending} handleFile={upload.mutate} />
        )}
      </SettingsItemRow>
      {upload.error === null ? null : (
        <p role="alert" className="bg-muted px-5 pb-4 text-xs text-status-failure">
          {upload.error.message}
        </p>
      )}
    </>
  );
};
