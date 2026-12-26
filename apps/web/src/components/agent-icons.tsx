import type { BrandAssetData } from '@malmhq/design-system';
import { BrandAsset, cursorAsset, opencodeAsset } from '@malmhq/design-system';

const svgAsset = (label: string, svg: string): BrandAssetData => ({
  label,
  width: 16,
  height: 16,
  kind: 'symbol',
  appearance: 'original',
  src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
});

// The marks as Figma draws them: the pixel crab for Claude Code, the gradient knot for Codex.
const claudeCodeAsset = svgAsset(
  'Claude Code',
  '<svg viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">\n<g id="Brand/Claude Code">\n<path id="Vector" d="M17.4983 8.7075H20V11.2925H17.5V13.8158H16.2608V16.25H15V13.8158H13.7608V16.25H12.5V13.8158H7.5V16.25H6.24V13.8158H5V16.25H3.73917V13.8158H2.5V11.2917H0V8.70833H2.5V3.75H17.4983V8.7075ZM5 8.7075H6.24V6.335H5V8.7075ZM13.7583 8.7075H15V6.335H13.7583V8.7075Z" fill-rule="evenodd" clip-rule="evenodd" fill="#D97757"/>\n</g>\n</svg>',
);
const codexSvg =
  '<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">\n<g id="Brand/Codex color" clip-path="url(#clip0_0_199)">\n<path id="Vector" d="M5.39067 0.304666C6.03288 0.0407421 6.73193 -0.0544995 7.42133 0.0279998C8.31 0.13 9.102 0.508 9.79733 1.16133C9.8067 1.1702 9.81812 1.17661 9.83057 1.17998C9.84302 1.18336 9.85611 1.18359 9.86867 1.18067C10.8073 0.95 11.71 1.03133 12.576 1.42467L12.618 1.44467L12.7207 1.49533C13.6253 1.964 14.274 2.67533 14.666 3.62733C14.8513 4.08 14.9447 4.55267 14.9467 5.04467C14.9597 5.41102 14.9193 5.77732 14.8267 6.132C14.8221 6.15008 14.8222 6.16902 14.8268 6.18707C14.8315 6.20513 14.8406 6.22172 14.8533 6.23533C15.3774 6.76668 15.7419 7.43444 15.9053 8.16267C16.162 9.43 15.8987 10.5727 15.1167 11.5893L14.9953 11.736C14.4774 12.3291 13.7976 12.758 13.0393 12.97C13.0228 12.9748 13.0076 12.9834 12.9951 12.9953C12.9826 13.0071 12.973 13.0217 12.9673 13.038C12.7973 13.5287 12.6267 13.9473 12.3093 14.366C11.51 15.4207 10.3347 16.0073 9.01067 16C7.95533 15.9947 7.02 15.6087 6.204 14.8427C6.19164 14.8313 6.17653 14.8234 6.16016 14.8196C6.1438 14.8159 6.12674 14.8165 6.11067 14.8213C5.76533 14.9327 5.41733 14.9487 5.04133 14.9447C4.44063 14.9398 3.84896 14.798 3.31133 14.53C2.7486 14.2509 2.25873 13.8443 1.88067 13.3427C1.74533 13.1633 1.61133 12.9947 1.51333 12.7953C1.37817 12.5206 1.26774 12.2343 1.18333 11.94C1.00612 11.2711 1.00222 10.5681 1.172 9.89733C1.17749 9.8815 1.17931 9.86464 1.17733 9.848C1.17403 9.83145 1.16536 9.81645 1.15267 9.80533C0.74172 9.38965 0.427582 8.8884 0.232666 8.33733C0.103617 7.99804 0.0287028 7.64056 0.0106664 7.278C-0.0215732 6.80059 0.020711 6.32107 0.136 5.85667C0.436 4.86733 1.00867 4.09133 1.854 3.528C2.042 3.40267 2.22067 3.30533 2.38867 3.236C2.57933 3.156 2.77067 3.08933 2.96267 3.03333C2.9764 3.02926 2.9889 3.02182 2.99903 3.01169C3.00916 3.00156 3.01659 2.98907 3.02067 2.97533C3.16626 2.45198 3.41666 1.96366 3.75667 1.54C4.21 0.976 4.75467 0.564 5.39067 0.304666ZM4.85467 5.538C4.78023 5.40778 4.65711 5.31246 4.51239 5.27302C4.36768 5.23357 4.21322 5.25323 4.083 5.32767C3.95278 5.4021 3.85746 5.52522 3.81802 5.66994C3.77857 5.81465 3.79823 5.96911 3.87267 6.09933L5.002 8.076L3.87667 9.97467C3.80767 10.1033 3.79106 10.2537 3.83029 10.3943C3.86952 10.5349 3.96157 10.6549 4.08721 10.7293C4.21285 10.8036 4.36235 10.8265 4.5045 10.7933C4.64664 10.76 4.77043 10.6731 4.85 10.5507L6.14333 8.36933C6.19434 8.28331 6.22165 8.1853 6.22247 8.0853C6.22329 7.98529 6.19759 7.88685 6.148 7.8L4.85467 5.538ZM8.48533 9.698C8.3413 9.70657 8.20597 9.76983 8.10702 9.87485C8.00807 9.97987 7.95296 10.1187 7.95296 10.263C7.95296 10.4073 8.00807 10.5461 8.10702 10.6512C8.20597 10.7562 8.3413 10.8194 8.48533 10.828H11.7173C11.8625 10.8209 11.9994 10.7583 12.0997 10.6531C12.1999 10.5478 12.2559 10.408 12.2559 10.2627C12.2559 10.1173 12.1999 9.97752 12.0997 9.87227C11.9994 9.76703 11.8625 9.70439 11.7173 9.69733H8.48533V9.698Z" fill-rule="evenodd" clip-rule="evenodd" fill="url(#paint0_linear_0_199)"/>\n</g>\n<defs>\n<linearGradient id="paint0_linear_0_199" x1="8" y1="2" x2="8" y2="14" gradientUnits="userSpaceOnUse">\n<stop stop-color="#B1A7FF"/>\n<stop offset="0.5" stop-color="#7A9DFF"/>\n<stop offset="1" stop-color="#3941FF"/>\n</linearGradient>\n<clipPath id="clip0_0_199">\n<rect width="16" height="16" fill="white"/>\n</clipPath>\n</defs>\n</svg>';
const codexAsset = svgAsset('Codex', codexSvg);

// Figma's sign-in frames draw their own marks: black Codex, black Cursor in "Works with" even in dark,
// and OpenCode with its inner block. Each entry is [light, dark]; one asset serves both themes.
const cursorSvg =
  '<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M7.66867 0.0873331L1.26067 3.78533C1.17568 3.8344 1.10508 3.90494 1.05594 3.98989C1.00679 4.07483 0.980837 4.1712 0.980666 4.26933V11.728C0.980666 11.928 1.08867 12.1113 1.26067 12.2107L7.66667 15.9107C7.76785 15.9689 7.88257 15.9996 7.99933 15.9996C8.1161 15.9996 8.23081 15.9689 8.332 15.9107L14.7387 12.2107C14.8235 12.1617 14.8939 12.0914 14.9431 12.0067C14.9922 11.922 15.0183 11.8259 15.0187 11.728V4.26933C15.0185 4.1712 14.9925 4.07483 14.9434 3.98989C14.8943 3.90494 14.8237 3.8344 14.7387 3.78533L8.33133 0.0873331C8.23009 0.0299536 8.11571 -0.000206949 7.99933 -0.000206949C7.88296 -0.000206949 7.76858 0.0299536 7.66733 0.0873331M1.77133 4.22533H14.138C14.3133 4.22533 14.4247 4.41667 14.336 4.56867L8.15333 15.2787C8.112 15.35 8.00067 15.3213 8.00067 15.2387V8.22333C8.00056 8.1544 7.98233 8.0867 7.94781 8.02703C7.91329 7.96735 7.8637 7.9178 7.804 7.88333L1.73067 4.37867C1.658 4.33667 1.688 4.22533 1.77133 4.22533Z" fill="black"/></svg>';
const openCodeAsset = (frame: string, block: string) =>
  svgAsset(
    'OpenCode',
    `<svg viewBox="0 0 16 20" xmlns="http://www.w3.org/2000/svg"><path d="M12 4H4V16H12V4ZM16 20H0V0H16V20Z" fill="${frame}"/><path d="M12 16H4V8H12V16Z" fill="${block}"/></svg>`,
  );
const signInCodex = [svgAsset('Codex', codexSvg.replace('url(#paint0_linear_0_199)', 'black'))];
const signInOpenCode = [openCodeAsset('#1F1F1F', '#D2D2D2'), openCodeAsset('#EEEEEE', '#4B4B4B')];
const signInCursor = svgAsset('Cursor', cursorSvg);
const signInMarks: Record<'pill' | 'works-with', Record<string, BrandAssetData[]>> = {
  pill: {
    codex: signInCodex,
    cursor: [signInCursor, svgAsset('Cursor', cursorSvg.replace('black', 'white'))],
    opencode: signInOpenCode,
  },
  'works-with': { codex: signInCodex, cursor: [signInCursor], opencode: signInOpenCode },
};

const agents: Record<string, { name: string; asset: BrandAssetData }> = {
  claude: { name: 'Claude Code', asset: claudeCodeAsset },
  'claude-plan': { name: 'Claude Code', asset: claudeCodeAsset },
  codex: { name: 'Codex', asset: codexAsset },
  cursor: { name: 'Cursor', asset: cursorAsset },
  opencode: { name: 'OpenCode', asset: opencodeAsset },
  'opencode-go-plan': { name: 'OpenCode', asset: opencodeAsset },
};

/** The model, naming the host only when it is not the lab's own API. */
export const modelLabel = ({ model, host }: { model: string; host?: string }) =>
  host === undefined || model.startsWith(`${host}/`) ? model : `${model} (${host})`;

/** The display name of an agent kind, or the kind itself when it is not one the API returns. */
export const agentName = (kind: string) => agents[kind]?.name ?? kind;

/** One agent mark at 16px (or the size in `className`), or null when there is no mark for the kind. */
export const AgentMark = ({
  kind,
  className = 'size-4',
  decorative = false,
  tone,
}: {
  kind: string;
  className?: string;
  decorative?: boolean;
  /** Draws the mark as that place on the sign-in page does. */
  tone?: keyof typeof signInMarks;
}) => {
  const agent = agents[kind];
  if (agent === undefined) {
    return null;
  }
  const marks = tone === undefined ? undefined : signInMarks[tone][kind];
  const light = marks?.[0] ?? agent.asset;
  const dark = marks?.[1];
  if (dark === undefined) {
    return (
      <BrandAsset asset={light} className={className} decorative={decorative} size="compact" />
    );
  }
  return (
    <>
      <BrandAsset
        asset={light}
        className={`${className} dark:hidden`}
        decorative={decorative}
        size="compact"
      />
      <BrandAsset
        asset={dark}
        className={`${className} hidden dark:block`}
        decorative={decorative}
        size="compact"
      />
    </>
  );
};

/** The brand icon of each agent kind, or the kind as text when there is no icon for it. */
export const AgentIcons = ({
  kinds,
  decorative = false,
}: {
  kinds: string[];
  /** True when the names are printed next to the icons. */
  decorative?: boolean;
}) => (
  // Preflight's max-width lets the images collapse, so the wrapper must not shrink.
  <span className="flex shrink-0 items-center gap-1">
    {[...new Set(kinds)].map((kind) => {
      const agent = agents[kind];
      return agent === undefined ? (
        <span className="text-xs text-muted-foreground" key={kind}>
          {kind}
        </span>
      ) : (
        <AgentMark decorative={decorative} key={kind} kind={kind} />
      );
    })}
  </span>
);
