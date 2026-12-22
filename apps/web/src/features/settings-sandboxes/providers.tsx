import type { ReactNode } from 'react';

import { E2bLogo, ModalLogo, SlashInfraLogo } from '#/features/settings-sandboxes/provider-logos';
import type { components } from '#/lib/api-schema.gen';

/** The hosted providers the tab offers, in Figma's order; the local Docker choice has no row. */
export const providers = [
  { name: 'e2b', label: 'E2B', logo: <E2bLogo /> },
  { name: 'slashinfra', label: 'SlashInfra', logo: <SlashInfraLogo /> },
  { name: 'modal', label: 'Modal', logo: <ModalLogo /> },
] as const satisfies readonly { name: string; label: string; logo: ReactNode }[];

export type Provider = (typeof providers)[number];
export type ProviderInfo = components['schemas']['sandboxSettings']['providers'][number];
