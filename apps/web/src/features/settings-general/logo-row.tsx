import {
  Button,
  Input,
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

import { ErrorLine } from '#/components/settings/settings-errors';
import { OrganizationLogo } from '#/components/settings/organization-logo';
import { SettingsItemRow } from '#/components/settings/settings-group';
import { errorMessage } from '#/lib/error-message';

/** Figma: 6px above the button, past its right edge, kept 12px inside a phone. */
const UploadHint = () => (
  <TooltipContent
    side="top"
    sideOffset={6}
    align="end"
    alignOffset={-45}
    collisionPadding={12}
    showArrow={false}
  >
    PNG or SVG, up to 2 MB
  </TooltipContent>
);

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
      <Input
        ref={input}
        type="file"
        accept="image/png,image/svg+xml"
        aria-label="Logo file"
        className="hidden"
        onChange={pick}
      />
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="surface" size="sm" disabled={disabled} onClick={open}>
              <UploadSimpleIcon aria-hidden />
              Upload
            </Button>
          </TooltipTrigger>
          <UploadHint />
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
        <ErrorLine className="bg-muted px-5 pb-4">{upload.error.message}</ErrorLine>
      )}
    </>
  );
};
