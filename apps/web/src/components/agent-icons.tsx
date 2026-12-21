import type { BrandAssetData } from '@malmhq/design-system';
import {
  BrandAsset,
  claudeColorAsset,
  codexColorAsset,
  opencodeAsset,
} from '@malmhq/design-system';

const assets: Record<string, BrandAssetData> = {
  claude: claudeColorAsset,
  'claude-plan': claudeColorAsset,
  codex: codexColorAsset,
  opencode: opencodeAsset,
  'opencode-go-plan': opencodeAsset,
};

/** The brand icon of each agent kind, or the kind as text when there is no icon for it. */
export const AgentIcons = ({ kinds }: { kinds: string[] }) => (
  <span className="flex items-center gap-1">
    {[...new Set(kinds)].map((kind) => {
      const asset = assets[kind];
      return asset === undefined ? (
        <span className="text-muted-foreground text-xs" key={kind}>
          {kind}
        </span>
      ) : (
        <BrandAsset asset={asset} key={kind} size="compact" />
      );
    })}
  </span>
);
