import { BrandAsset, claudeColorAsset } from '@malmhq/design-system';
import type { ReactNode } from 'react';

import {
  anthropicLogo,
  chatGptMark,
  deepSeekLogo,
  openAiLogo,
  openCodeLogo,
} from '#/features/settings-ai-providers/provider-logos';

export interface Provider {
  /** Also the name of its `model` secret. */
  id: 'anthropic' | 'openai' | 'deepseek' | 'opencode-go';
  name: string;
  logo: ReactNode;
  keyPage: { label: string; href: string };
  /** Its plan can be signed in to here, so Connect first asks which to use. */
  signIn?: { label: string; title: string; planNote: string; keyNote: string };
  /** A login the CLI saves; `secret` is the name of its `plan` secret. */
  plan?: { secret: string; label: string; icon: ReactNode };
}

export const providers: Provider[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    logo: anthropicLogo,
    keyPage: { label: 'console.anthropic.com', href: 'https://console.anthropic.com' },
    plan: {
      secret: 'claude-plan',
      label: 'Claude',
      icon: <BrandAsset asset={claudeColorAsset} className="size-3.5" decorative />,
    },
  },
  {
    id: 'openai',
    name: 'OpenAI',
    logo: openAiLogo,
    keyPage: { label: 'platform.openai.com', href: 'https://platform.openai.com' },
    plan: { secret: 'chatgpt-plan', label: 'ChatGPT', icon: chatGptMark },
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
      label: 'OpenCode Go',
      title: 'Sign in with OpenCode',
      planNote: 'Sign in. No API bill.',
      keyNote: 'Uses your Go plan.',
    },
    plan: {
      secret: 'opencode-go-plan',
      label: 'OpenCode Go',
      icon: <span className="flex size-3.5 items-center justify-center">{openCodeLogo}</span>,
    },
  },
];
