import type { BrandAssetData } from '@malmhq/design-system';
import {
  BrandAsset,
  claudeColorAsset,
  codexColorAsset,
  opencodeAsset,
} from '@malmhq/design-system';

const agents: Record<string, { name: string; asset: BrandAssetData }> = {
  claude: { name: 'Claude Code', asset: claudeColorAsset },
  'claude-plan': { name: 'Claude Code', asset: claudeColorAsset },
  codex: { name: 'Codex', asset: codexColorAsset },
  opencode: { name: 'OpenCode', asset: opencodeAsset },
  'opencode-go-plan': { name: 'OpenCode', asset: opencodeAsset },
};

/** The display name of an agent kind, or the kind itself when it is not one the API returns. */
export const agentName = (kind: string) => agents[kind]?.name ?? kind;

/** The brand icon of each agent kind, or the kind as text when there is no icon for it. */
export const AgentIcons = ({
  kinds,
  decorative = false,
}: {
  kinds: string[];
  /** True when the names are printed next to the icons. */
  decorative?: boolean;
}) => (
  <span className="flex items-center gap-1">
    {[...new Set(kinds)].map((kind) => {
      const agent = agents[kind];
      return agent === undefined ? (
        <span className="text-muted-foreground text-xs" key={kind}>
          {kind}
        </span>
      ) : (
        <BrandAsset asset={agent.asset} decorative={decorative} key={kind} size="compact" />
      );
    })}
  </span>
);
