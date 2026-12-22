import type { BrandAssetData } from '@malmhq/design-system';
import {
  BrandAsset,
  Button,
  claudeColorAsset,
  codexColorAsset,
  cursorAsset,
  opencodeAsset,
} from '@malmhq/design-system';
import { CopyIcon } from '@phosphor-icons/react';

import { AuthCard } from '#/components/auth/auth-page';
import { agentPrompt, CopyAgentPrompt } from '#/components/copy-agent-prompt';

/** The agent brand marks, in the order Figma draws them in each place. */
const AgentMarks = ({ assets }: { assets: BrandAssetData[] }) => (
  <span className="flex items-center gap-1">
    {assets.map((asset) => (
      <BrandAsset
        asset={asset}
        className="h-4 w-auto"
        decorative
        key={asset.label}
        size="compact"
      />
    ))}
  </span>
);

const pillAssets = [claudeColorAsset, opencodeAsset, cursorAsset, codexColorAsset];
const worksWithAssets = [claudeColorAsset, codexColorAsset, opencodeAsset, cursorAsset];

/** Opens the agent prompt, under the sign-in card. */
export const AgentSignUpButton = ({ onClick }: { onClick: () => void }) => (
  <Button onClick={onClick} size="lg" type="button" variant="outline">
    <AgentMarks assets={pillAssets} />
    Let your agent sign up
  </Button>
);

/** The agent prompt card: the onboarding prompt with a copy button. */
export const AgentPromptCard = ({ onSkip }: { onSkip: () => void }) => (
  <AuthCard
    className="max-w-140"
    description="Paste this into your coding agent. It fetches the onboarding guide and walks you through setup."
    roomy
    title="Set up Malm with your coding agent"
  >
    <p className="bg-muted-subtle rounded-md p-4 font-mono text-sm font-normal break-words dark:bg-transparent">
      {agentPrompt}
    </p>
    <div className="flex gap-2">
      <CopyAgentPrompt icon={<CopyIcon />} label="Copy prompt" />
      <Button onClick={onSkip} type="button" variant="ghost">
        Skip, I will do it myself
      </Button>
    </div>
    <div className="flex items-center gap-2">
      <p className="text-muted-foreground text-xs">Works with</p>
      <AgentMarks assets={worksWithAssets} />
    </div>
  </AuthCard>
);
