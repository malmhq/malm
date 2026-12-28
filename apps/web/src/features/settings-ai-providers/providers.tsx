import { BrandAsset, claudeColorAsset } from '@malmhq/design-system';
import type { ReactNode } from 'react';

import type { components } from '#/lib/api-schema.gen';

import {
  anthropicButtonMark,
  anthropicLogo,
  chatGptMark,
  deepSeekLogo,
  openAiButtonMark,
  openAiLogo,
  openCodeButtonMark,
  openCodeLogo,
} from '#/features/settings-ai-providers/provider-logos';

export interface Provider {
  /** Also the name of its `model` secret. */
  id: components['schemas']['aiProvider']['id'];
  name: string;
  logo: ReactNode;
  keyPage: { label: string; href: string };
  /** Its plan can be signed in to here, so Connect first asks which to use. */
  signIn?: {
    plan: 'opencode-go-plan' | 'chatgpt-plan' | 'claude-plan';
    /** Who the person signs in with, and its mark for the link to its page. */
    service: string;
    mark: ReactNode;
    label: string;
    planNote: string;
    keyNote: string;
    /** No browser sign-in here: the plan takes a token from `claude setup-token` instead. */
    setupToken?: boolean;
  };
  /** How its row names a saved plan login. */
  plan?: { label: string; icon: ReactNode };
}

export const providers: Provider[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    logo: anthropicLogo,
    keyPage: { label: 'console.anthropic.com', href: 'https://console.anthropic.com' },
    signIn: {
      plan: 'claude-plan',
      service: 'Claude',
      mark: anthropicButtonMark,
      label: 'Claude',
      planNote: 'Pro or Max. No API bill.',
      keyNote: 'Billed by usage.',
    },
    plan: {
      label: 'Claude',
      icon: <BrandAsset asset={claudeColorAsset} className="size-3.5" decorative />,
    },
  },
  {
    id: 'openai',
    name: 'OpenAI',
    logo: openAiLogo,
    keyPage: { label: 'platform.openai.com', href: 'https://platform.openai.com' },
    signIn: {
      plan: 'chatgpt-plan',
      service: 'ChatGPT',
      mark: openAiButtonMark,
      label: 'ChatGPT',
      planNote: 'Plus or Pro. No API bill.',
      keyNote: 'Billed by usage.',
    },
    plan: { label: 'ChatGPT', icon: chatGptMark },
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    logo: deepSeekLogo,
    keyPage: { label: 'platform.deepseek.com', href: 'https://platform.deepseek.com' },
  },
  {
    id: 'opencode-go',
    name: 'OpenCode Go',
    logo: openCodeLogo,
    keyPage: { label: 'opencode.ai', href: 'https://opencode.ai' },
    signIn: {
      plan: 'opencode-go-plan',
      service: 'OpenCode',
      mark: openCodeButtonMark,
      label: 'OpenCode Go',
      planNote: 'Sign in. No API bill.',
      keyNote: 'Uses your Go plan.',
    },
    plan: {
      label: 'OpenCode Go',
      icon: <span className="flex size-3.5 items-center justify-center">{openCodeLogo}</span>,
    },
  },
];

/** Only a browser sign-in opens the provider's page: a key or setup token is pasted here. */
export const opensProviderPage = ({ signIn }: Provider) =>
  signIn !== undefined && signIn.setupToken !== true;

const withSetupToken = (provider: Provider): Provider =>
  provider.signIn?.plan === 'claude-plan'
    ? { ...provider, signIn: { ...provider.signIn, setupToken: true } }
    : provider;

/** A plan the server cannot sign in to in the browser is saved with a pasted token. */
export const offered = (claudeSignIn: boolean) =>
  claudeSignIn ? providers : providers.map(withSetupToken);
