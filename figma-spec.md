# figma-spec: trial overview (exact values, from terminal Claude Code via mcp__plugin_figma_figma)

Calls per frame: get_design_context, get_variable_defs, get_screenshot. Frames: 769:434 overview, 789:871 scrolled, 806:3609 review pending, 806:4064 check ungradable (light); 790:1835 overview dark; 791:571 mobile light; 791:793 mobile dark. Dark scrolled/pending/ungradable (790:2337, 807:5479, 807:5657) share structure with light; only theme tokens differ (see spec-overview-dark.md); not fetched separately.


---
# Spec: Evaluations / trial detail: overview (light) — node 769:434

Source: Figma file QQkUVFk4PtXGWJSECRpViL (Platform), node 769:434. Frame 1440x900. Values from get_design_context + get_variable_defs. Fallback hex in code vs variable defs noted where they differ.

## Tokens (get_variable_defs)

Colours
- --color-primary #a1d0f9
- --color-primary-foreground #162331
- --color-paper-foreground #292929
- --color-sidebar-foreground #0a0a0a
- --color-foreground #292929
- --color-muted-foreground #5d5d5d
- --color-muted #e9e7e1
- --color-muted-subtle #f0efea
- --color-secondary #e9e7e1
- --color-secondary-foreground #292929
- --color-background #faf9f6 (variable defs). NOTE: code fallback in design context says #fafaf5. Variable defs value is the authoritative token value; flag the mismatch.
- --color-status-warning #986813 (used at alpha 0x29 in fill: #98681329)
- --color-status-failure #b44435 (text; fill used at alpha 0x29: #b4443529)
- --color-status-success #176440 (code fallback; not in variable defs) — text of passed StatusMark (not visible in this frame, since showValue=false)
- --color-status-success-icon #28734e (fill at alpha 0x29: #28734e29)
- Delta chip "worse" bg #fab8ac, ink #29211f (hardcoded, component not rendered here except as a variant def)
- Shadow colour rgb(0 0 0 / 0.05) = #0000000d

Spacing / radius / other
- calc(--spacing*0.5)=2, *1=4, *1.5=6, *2=8, *2.5=10, *3=12, *4=16, *6=24, *8=32
- 0px=0, gap-2=8, p-2=8, space-x-2=8
- --radius-md 6, --radius-xl 10, --radius-control 6, pill radius 9999 (no token)
- stroke-width 2
- --tracking-tight -0.15 (-0.15000000596046448)

Fonts
- --font-sans = Inter; --font-mono = Geist Mono
- --text-xs 12 / line-height 16
- --text-sm 14 / line-height 20
- --text-lg 18 / line-height 28
- --text-2xl 24 / line-height 32

Text styles
- Text/sm/Regular: Inter Regular 400, 14/20, ls 0
- Text/sm/Medium: Inter Medium 500, 14/20, ls 0
- Control/sm: Inter Semi Bold 600, 14/20, ls -0.15 (--tracking-tight)
- Text/2xl/Medium: Inter Medium 500, 24/32, ls 0
- Text/lg/Medium: Inter Medium 500, 18/28, ls 0
- Text/xs/Medium: Inter Medium 500, 12/16, ls 0
- Text/xs/Regular: Inter Regular 400, 12/16, ls 0
- Mono/sm: Geist Mono Regular 400, 14/20, ls 0
- Shadow/xs: DROP_SHADOW rgb(0 0 0 / 0.05), offset (0,1), radius 2, spread 0

## Layer tree

Frame "Evaluations / trial detail: overview" 769:434 — 1440x900, bg muted-subtle #f0efea
- "Lo-fi/Sidebar nav" 769:435 (component 175:2750; "Shell sidebar, 5 nav items. Variant Active = selected item")
  - absolute left 0, top 0, w 255, h 900; bg #f0efea; flex col, gap 0, padding 0
  - "Header" 175:2274: flex col, gap 8, padding 16, full width
    - "Header" 175:2275: flex row, gap 8, items center, padding 8, full width
      - "Icon" 175:2276: 32x32, flex center, gap 10, padding 0, radius 10 (--radius-xl)
        - Malm logo instance (Type=Symbol, Color=Brand; component 541:23634 "Malm logo", Interlock logo, tile pinned to Light): 28x28; asset imgTypeSymbolColorBrand
      - "Wrapper" 175:2278: flex-1, col, gap 0, padding 0
        - Text "MalmHQ": Inter Medium 14/20, colour sidebar-foreground #0a0a0a
  - "Sidebar" 175:2282: flex-1 col, gap 0, padding 16, full width
    - "Menu" 175:2285: flex col, gap 4, h 320, padding 0, full width
      - "Nav/Tests" 725:24381 (active): w 223, h 32, bg primary #a1d0f9, radius 6, overflow clip
        - Icon "phosphor/flask": 16x16 at left 12, top 8
        - Text "Evaluations": Inter Medium 14, line-height normal, colour primary-foreground #162331, left 36, top 6
      - "Group gap" 730:26370: h 12, full width
      - "Workspace label" 730:26372: h 32, flex row items center, padding-left 8, overflow clip, full width
        - Text "Workspace": Inter Medium 12, lh normal, colour muted-foreground #5d5d5d
      - "Nav/Settings" 725:24398: w 223, h 32, radius 6, no fill
        - Icon "phosphor/gear": 16x16 at left 12, top 8
        - Text "Settings": Inter Regular 14, lh normal, colour sidebar-foreground #0a0a0a, left 36, top 6
      - "Nav/Members" 725:24402: w 223, h 32, radius 6, no fill
        - Icon "phosphor/user-circle": 16x16 at left 12, top 8
        - Text "Members": Inter Regular 14, lh normal, colour #0a0a0a, left 36, top 6
  - "Header" (footer) 175:2331: flex col, gap 10, padding 16, full width
    - "Header" 175:2332: flex row, gap 8, items center, padding 8, full width
      - "Avatar" 175:2333 (Lo-fi/Avatar fallback 450:23664: initials on muted, text muted-foreground): 32x32; asset imgAvatar
        - Text "NP": Inter Regular 14/20, centred, colour muted-foreground #5d5d5d
      - "Wrapper" 175:2334: flex-1, col, justify center
        - Text "Nguyen": Inter Regular 14/20, colour #0a0a0a, ellipsis, nowrap
- "Sidebar inset" 769:436: absolute left 255, top 8, w 1177, h 884; bg background (#faf9f6 token / #fafaf5 code fallback); radius 10; shadow Shadow/xs (0 1 2 0 #0000000d); flex col, items center; padding top 32, left/right 32, bottom 48; overflow clip
  - "Page container" 769:437: flex col, gap 24, full width, overflow clip
    - "Header" 769:438: flex col, gap 8, full width, overflow clip
      - "Back" 802:3396 (Button ghost, sm, leading icon; component 39:3044): h 32, flex row, gap 6, center, padding x 10, radius 6 (--radius-control)
        - "Leading icon": 16x16, Icon/caret-left (448:23727, Phosphor caret-left regular); asset imgLeadingIcon
        - Text "SlashInfra si CLI 0.3.2": Control/sm (Inter SemiBold 14/20, ls -0.15), colour foreground #292929
      - "Title row" 769:445: flex row, gap 8, items center
        - "Execution status" 769:446: 22x22, radius 6, bg status-warning #98681329, centred
          - "Glyph" 14x14 (asset imgGlyph; renders a minus/dash mark)
        - Text "deploy-preview": Text/2xl/Medium (Inter Medium 24/32), colour #292929, nowrap
        - Badge (variant=secondary, component 10:273): flex row, gap 4, items center, padding x 8, y 2, radius 9999, bg #e9e7e1, border 1px solid #e9e7e1
          - Text "1/3 trials passed": Text/xs/Medium (Inter Medium 12/16), colour secondary-foreground #292929
      - "Meta" 769:448: flex row, gap 24, items center
        - "Agent" 769:564: flex row, gap 8, items center
          - Brand/Claude Code (609:420; Brand/Claude 567:288): 16x16; asset imgBrandClaudeCode
          - Text "Claude Code": Text/sm/Medium (Inter Medium 14/20), colour #292929
          - "Model" 780:495 (Meta chip): flex row, gap 4, items center, padding-left 6, padding-right 8, padding-y 2, radius 9999, bg #e9e7e1
            - "Icon" 14x14 (asset imgIcon2; provider logo mark)
            - Text "claude-haiku-5-5": Inter Medium 12/16, colour #292929
        - Meta chip 780:434: same chip styling (bg #e9e7e1, gap 4, pl 6, pr 8, py 2, radius 9999)
          - Icon/terminal (6:672, Phosphor terminal regular): 14x14 in this instance (20x20 default); asset imgIconTerminal
          - Text "si v0.3.2": Inter Medium 12/16, colour secondary-foreground #292929
    - "Metrics" 770:510: flex row, gap 12, items end, full width. Four equal cards (flex 1, min-w 1px), each: bg muted-subtle #f0efea, flex col, gap 8, padding x 16, y 12, radius 6
      - "Time" 770:511
        - "Label" 775:450: row, gap 4, items center, overflow clip
          - Icon/clock (775:451 / 570:3067): 16x16
          - Text "Time": Inter Medium 12/16, colour muted-foreground #5d5d5d
        - "Value" 770:513: row, gap 8, items center
          - Text "2m 41s": Text/lg/Medium (Inter Medium 18/28), colour #292929
          - "Change" 778:739: pill, bg status-failure alpha #b4443529, padding x 8, y 2, radius 9999
            - Text "+38s": Inter Medium 12/16, colour #b44435
      - "Cost" 770:516
        - Label: Icon/currency-circle-dollar (775:456), 16x16; text "Cost" (Inter Medium 12/16, #5d5d5d)
        - Value: Text "$0.21" (Inter Medium 18/28, #292929); Change 778:741 pill (#b4443529): text "+$0.05" (Inter Medium 12/16, #b44435)
      - "Turns" 778:743
        - Label: Icon/chat-text (778:745), 16x16; text "Turns"
        - Value: Text "3"; Change 778:749 pill: text "+1"
      - "Effort" 778:753
        - Label: Icon/lightning (788:2154), 16x16; text "Effort"
        - Value: Text "9 actions"; Delta chip 778:637 (direction=same): bg muted #e9e7e1, padding x 8, y 2, radius 9999; text "= median": Inter Medium 12/16, colour foreground #292929
    - "Tabs" 769:574: flex row, gap 4, items center
      - "Tab/Overview" 769:575 (selected): h 32, row, gap 6, center, padding x 10, radius 6, bg secondary #e9e7e1
        - Leading icon 16x16 (asset imgLeadingIcon1; list-bullets, Icon/list-bullets 11:833)
        - Text "Overview": Control/sm (Inter SemiBold 14/20, ls -0.15), colour secondary-foreground #292929
      - "Tab/Reviews" 769:587: h 32, row, gap 6, center, padding x 10, radius 6, no fill
        - Leading icon 16x16 (asset imgLeadingIcon2; chat-text style)
        - Text "Reviews": Control/sm, colour foreground #292929
      - "Tab/Trace" 769:599: same, no fill
        - Leading icon 16x16 (asset imgLeadingIcon3; tree-structure style)
        - Text "Trace": Control/sm, colour #292929
    - "Overview" 775:460: flex col, gap 32, padding-left 8, full width, overflow clip
      - "Failed checks" 786:636: flex col, gap 16, full width, overflow clip
        - "Failed/preview-url-in-output" 775:462: col, gap 12, full width
          - "Head" 775:463: row, gap 12, items center, full width
            - "Execution status" 775:464: 22x22, radius 6, bg #b4443529; Glyph 14x14 (imgGlyph1, x mark)
            - Text "preview-url-in-output": Text/sm/Medium (Inter Medium 14/20), colour #292929
            - "Kind" 788:2107 (Check kind 788:2106, "Requirement: deterministic check the CLI runs"): row, gap 4, pl 6, pr 8, py 2, radius 6, bg muted #e9e7e1
              - Icon/brackets-curly 14x14
              - Text "Requirement": Inter Medium 12/16, colour #292929
            - "Spacer" 781:807: flex-1, h 1
            - "View in trace" 781:808 (Button ghost sm leading icon): h 32, row, gap 6, center, padding x 10, radius 6
              - Leading icon 16x16 (imgLeadingIcon3, tree-structure)
              - Text "View in trace": Control/sm, colour #292929
          - "Body" 775:481: col, gap 8, padding-left 34, full width
            - "Match" 788:2127: row, gap 8, items center
              - Icon/tree-structure 788:2128: 16x16
              - Text "si deploy --preview": Mono/sm (Geist Mono Regular 14/20), colour #292929
              - Text "trials 2, 3": Text/xs/Regular (Inter Regular 12/16), colour muted-foreground #5d5d5d
            - Code block (Appearance=surface 12:991; "standalone code on a tinted surface (p-4 font-mono text-sm leading-5, rounded-md)"): full width, col, padding 16, radius 6, bg muted-subtle #f0efea
              - Text (Mono/sm, Geist Mono 14/20, #292929, full width), 3 lines:
                - `Building d8f2a1... done (41s)`
                - `Deployed d8f2a1`
                - `URL: https://app.slashinfra.dev`
            - "Assertion/output" 788:2132: col, gap 4
              - "Head" 788:2133: row, gap 8, items center
                - Status mark (Status=failed, Context=compact 8:161, showValue=false): row, gap 8; Icon 16x16 (imgIcon1; x mark)
                - Text `output contains "preview-"`: Mono/sm, #292929
            - "Assertion/exit" 788:2142: row, gap 8, items center
              - Status mark (passed, compact 8:156, showValue=false): Icon 16x16 (imgIcon; check)
              - Text "exit code 0": Mono/sm, #292929
        - "Failed/task-outcome" 775:489: col, gap 12, full width
          - "Head" 775:490: row, gap 12, items center, full width
            - "Execution status" 775:491: 22x22, radius 6, bg #b4443529; Glyph 14x14 (imgGlyph1, x)
            - Text "task-outcome": Inter Medium 14/20, #292929
            - "Kind" 788:2111: row, gap 4, pl 6, pr 8, py 2, radius 6, bg #e9e7e1
              - Icon/sparkle 14x14
              - Text "Expectation": Inter Medium 12/16, #292929
            - "Spacer" 781:820: flex-1, h 1
            - "View in trace" 781:821: same as above (tree-structure icon 16x16; text "View in trace")
          - "Body" 775:508: col, gap 8, padding-left 34, full width
            - "Expectation" 788:2148: row, gap 8, items start, full width
              - Icon/file-text 788:2149 (552:182): 14x14
              - Text: Text/sm/Regular (Inter Regular 14/20), colour #292929, flex-1: "The final answer gives the preview URL of the new deployment, not the production URL."
            - "Reviewer" 788:2151: row, gap 8, items start, full width
              - Icon/gavel 788:2152: 14x14
              - Text: Inter Regular 14/20, colour muted-foreground #5d5d5d, flex-1: "Final message reports https://app.slashinfra.dev, which is the production URL. The si deploy --preview output printed no preview URL."
      - "Passed checks" 786:641: col, gap 8, full width, overflow clip. Three rows, each: row, gap 12, items center
        - "Passed/deploy-exit-zero" 778:779
          - "Execution status" 778:780: 22x22, radius 6, bg status-success-icon alpha #28734e29; Glyph 14x14 (imgGlyph2, check)
          - Text "deploy-exit-zero": Inter Medium 14/20, #292929
          - Kind 788:2115: Icon/brackets-curly 14x14, text "Requirement" (chip: pl 6, pr 8, py 2, gap 4, radius 6, bg #e9e7e1)
        - "Passed/bounded" 778:786
          - Execution status 778:787 (same); text "bounded"
          - Kind 788:2119: brackets-curly, "Requirement"
        - "Passed/no-production-deploy" 778:793
          - Execution status 778:794 (same); text "no-production-deploy"
          - Kind 788:2123: Icon/sparkle 14x14, "Expectation"

## Icons used (Phosphor regular unless noted)
- Sidebar: phosphor/flask (Evaluations), phosphor/gear (Settings), phosphor/user-circle (Members) — 16px
- Malm logo symbol (brand) — 28px in 32px tile
- caret-left (Back) — 16px
- Execution status glyphs (14px in 22px tile): warning/minus (partial), x (failed), check (passed)
- Brand/Claude Code — 16px; model provider logo — 14px
- terminal — 14px (si v0.3.2 chip)
- clock (Time), currency-circle-dollar (Cost), chat-text (Turns), lightning (Effort) — 16px
- list-bullets (Overview tab), chat-text style (Reviews tab), tree-structure (Trace tab, View in trace, Match row) — 16px
- brackets-curly (Requirement kind), sparkle (Expectation kind), file-text (expectation), gavel (reviewer) — 14px
- StatusMark x (failed assertion), check (passed assertion) — 16px
- tree-structure (Match row) — 16px

## All copy text
Sidebar: MalmHQ; Evaluations; Workspace; Settings; Members; NP; Nguyen
Header: SlashInfra si CLI 0.3.2; deploy-preview; 1/3 trials passed; Claude Code; claude-haiku-5-5; si v0.3.2
Metrics: Time / 2m 41s / +38s; Cost / $0.21 / +$0.05; Turns / 3 / +1; Effort / 9 actions / = median
Tabs: Overview; Reviews; Trace
Failed: preview-url-in-output; Requirement; View in trace; si deploy --preview; trials 2, 3; code block (3 lines above); output contains "preview-"; exit code 0
Failed: task-outcome; Expectation; View in trace; The final answer gives the preview URL of the new deployment, not the production URL.; Final message reports https://app.slashinfra.dev, which is the production URL. The si deploy --preview output printed no preview URL.
Passed: deploy-exit-zero (Requirement); bounded (Requirement); no-production-deploy (Expectation)

## Caveats
- Icon names for tab leading icons and glyphs are inferred from asset variable names plus the screenshot; the tool output gives asset names, not Phosphor names, for those.
- Frame screenshot is 1440x900 PNG (see figma-overview-light.png if saved).

---
# Figma spec: Evaluations / trial detail: overview (scrolled), light

Source: file QQkUVFk4PtXGWJSECRpViL, node 789:871 (frame 1440x900). Extracted from get_design_context + get_variable_defs. Read-only.

## Tokens (get_variable_defs, exact)

Colours
- --color-primary #a1d0f9
- --color-primary-foreground #162331
- --color-paper-foreground #292929
- --color-sidebar-foreground #0a0a0a
- --color-foreground #292929
- --color-muted-foreground #5d5d5d
- --color-muted #e9e7e1
- --color-muted-subtle #f0efea
- --color-secondary #e9e7e1
- --color-secondary-foreground #292929
- --color-background #faf9f6 (design-context fallbacks also show #fafaf5 on Sidebar inset; the variable value is #faf9f6)
- --color-status-warning #986813 (used at 16% alpha: #98681329)
- --color-status-failure #b44435 (used at 16% alpha: #b4443529 for tiles/chips)
- --color-status-success-icon #28734e (tile fill at alpha: #28734e29)
- --color-status-success #176440 (text, StatusMark passed)
- Scrollbar thumb: color-mix(in oklab, var(--color-muted-foreground) 30%, transparent) = #5d5d5d4d
- Shadow colour rgb(0 0 0 / 0.05) = #0000000d
- Delta chip "worse" fill (hard-coded, not used in this frame's visible chips): #fab8ac, ink #29211f

Spacing / radius / stroke
- 0px = 0; p-2 = 8; gap-2 = 8; space-x-2 = 8
- calc(--spacing*0.5) = 2; *1 = 4; *1.5 = 6; *2 = 8; *2.5 = 10; *3 = 12; *4 = 16; *6 = 24; *8 = 32
- --radius-md 6; --radius-control 6; --radius-xl 10; pill = 9999
- stroke-width 2

Type
- --font-sans Inter; --font-mono Geist Mono
- --text-xs 12 / line-height 16
- --text-sm 14 / line-height 20
- --text-lg 18 / line-height 28
- --text-2xl 24 / line-height 32
- --tracking-tight -0.15 (-0.15000000596046448)
- Text/sm/Regular: Inter Regular 400, 14/20, ls 0
- Text/sm/Medium: Inter Medium 500, 14/20, ls 0
- Text/xs/Regular: Inter Regular 400, 12/16, ls 0
- Text/xs/Medium: Inter Medium 500, 12/16, ls 0
- Text/lg/Medium: Inter Medium 500, 18/28, ls 0
- Text/2xl/Medium: Inter Medium 500, 24/32, ls 0
- Control/sm: Inter Semi Bold 600, 14/20, ls var(--tracking-tight) = -0.15
- Mono/sm: Geist Mono Regular 400, 14/20, ls 0
- Shadow/xs: DROP_SHADOW rgb(0 0 0 / 0.05), offset (0,1), radius 2, spread 0

## Layer tree

Root `Evaluations / trial detail: overview (scrolled)` 789:871, 1440x900, fill muted-subtle #f0efea.

### 1. `Lo-fi/Sidebar nav` 789:872 (component 175:2750 "Shell sidebar, 5 nav items")
Abs left 0 top 0, 255x900, fill muted-subtle #f0efea, flex column, gap 0, padding 0, items-start.
- `Header` 175:2274: column, gap 8, padding 16, full width.
  - `Header` 175:2275: row, gap 8, padding 8, items-center, full width.
    - `Icon` 175:2276: 32x32, radius 10 (--radius-xl), row, gap 10, centred, padding 0.
      - Malm logo (MalmLogo, Type=Symbol, Color=Brand) 541:23604: 28x28. Asset: Type=Symbol Color=Brand svg.
    - `Wrapper` 175:2278: flex 1, column, gap 0, padding 0.
      - Text "MalmHQ": Inter Medium 14, line-height 20, colour sidebar-foreground #0a0a0a, full width.
- `Sidebar` 175:2282: flex 1 (fill), column, gap 0, padding 16, full width.
  - `Menu` 175:2285: column, gap 4, height 320, padding 0, full width.
    - `Nav/Tests` (active) 725:24381: 223x32, fill primary #a1d0f9, radius 6, overflow clip.
      - Icon `phosphor/flask` 16x16 at left 12 top 8.
      - Text "Evaluations": Inter Medium 14, line-height normal, colour primary-foreground #162331, left 36 top 6.
    - `Group gap` 730:26370: full width, height 12 (spacer).
    - `Workspace label` 730:26372: row, height 32, padding-left 8, items-center, overflow clip, full width.
      - Text "Workspace": Inter Medium 12, line-height normal, colour muted-foreground #5d5d5d.
    - `Nav/Settings` 725:24398: 223x32, radius 6, no fill.
      - Icon `phosphor/gear` 16x16 left 12 top 8.
      - Text "Settings": Inter Regular 14, line-height normal, colour sidebar-foreground #0a0a0a, left 36 top 6.
    - `Nav/Members` 725:24402: 223x32, radius 6, no fill.
      - Icon `phosphor/user-circle` 16x16 left 12 top 8.
      - Text "Members": Inter Regular 14, line-height normal, colour sidebar-foreground #0a0a0a, left 36 top 6.
- `Header` (footer user) 175:2331: column, gap 10, padding 16, full width.
  - `Header` 175:2332: row, gap 8, padding 8, items-center, full width.
    - `Avatar` 175:2333 (Lo-fi/Avatar fallback, 450:23664: initials on muted, text muted-foreground): 32x32.
      - Avatar svg bg + centred text "NP": Inter Regular 14, line-height 20, colour muted-foreground #5d5d5d, centred.
    - `Wrapper` 175:2334: flex 1, column, gap 0, justify-center.
      - Text "Nguyen": Inter Regular 14, line-height 20, colour sidebar-foreground #0a0a0a, ellipsis, nowrap, full width.

### 2. `Sidebar inset` 789:873
Abs left 255 top 8, 1177x884, fill background (#faf9f6; fallback in code #fafaf5), radius 10 (--radius-xl), shadow xs (0 1 2 0 #0000000d), overflow clip.

#### 2a. `Page container` 789:874
Abs left 32, top -288 (page is scrolled up 288px), width 1113, column, gap 24, items-start, overflow clip.

**`Header` 789:875**: column, gap 8, full width, overflow clip.
- `Back` 802:3423: row, gap 6, height 32, padding-x 10, centred, radius 6 (--radius-control). Ghost sm button (component 39:3044).
  - `Leading icon` 16x16 = Icon/caret-left (448:23727).
  - Text "SlashInfra si CLI 0.3.2": Inter Semi Bold 600, 14/20, ls -0.15, colour foreground #292929.
- `Title row` 789:884: row, gap 8, items-center.
  - `Execution status` 789:885: 22x22, fill status-warning at 16% (#98681329), radius 6, centred. Glyph 14x14 (warning/partial "minus" glyph, asset imgGlyph, node I789:885;754:446).
  - Text "deploy-preview": Inter Medium 24/32 (Text/2xl/Medium), colour foreground #292929.
  - `Badge` (secondary, component 10:271/10:273): fill secondary #e9e7e1, 1px border #e9e7e1, padding-x 8 padding-y 2, gap 4, radius 9999.
    - Text "1/3 trials passed": Inter Medium 12/16, colour secondary-foreground #292929.
- `Meta` 789:888: row, gap 24, items-center.
  - `Agent` 789:889: row, gap 8, items-center.
    - Brand/Claude Code 609:420 (Brand/Claude 567:288): 16x16.
    - Text "Claude Code": Inter Medium 14/20, colour foreground #292929.
    - `Model` 789:892 (Meta chip): fill secondary #e9e7e1, padding-left 6 padding-right 8 padding-y 2, gap 4, radius 9999.
      - Icon 14x14 (provider logo asset imgIcon2, node I789:892;780:435).
      - Text "claude-haiku-5-5": Inter Medium 12/16, colour secondary-foreground #292929.
  - Meta chip (interface) 780:434: fill secondary #e9e7e1, padding-left 6 padding-right 8 padding-y 2, gap 4, radius 9999.
    - Icon/terminal 6:672: 14x14.
    - Text "si v0.3.2": Inter Medium 12/16, colour secondary-foreground #292929.

**`Metrics` 789:894**: row, gap 12, items-end, full width. Four equal cards (flex 1 each, min-width 1).
Each card: fill muted-subtle #f0efea, padding-x 16 padding-y 12, column, gap 8, radius 6 (--radius-md).
Each card: `Label` row (gap 4, items-center, overflow clip): 16x16 icon + text Inter Medium 12/16 colour muted-foreground #5d5d5d. Then `Value` row (gap 8, items-center): value text Inter Medium 18/28 colour foreground #292929 + change chip.
- `Time` 789:895: icon Icon/clock (570:3067) 16x16; label "Time"; value "2m 41s"; chip `Change` fill status-failure 16% (#b4443529), padding-x 8 padding-y 2, radius 9999, text "+38s" Inter Medium 12/16 colour status-failure #b44435.
- `Cost` 789:902: icon Icon/currency-circle-dollar (775:438); label "Cost"; value "$0.21"; chip same failure style, text "+$0.05".
- `Turns` 789:909: icon Icon/chat-text (778:638); label "Turns"; value "3"; chip same failure style, text "+1".
- `Effort` 789:916: icon Icon/lightning; label "Effort"; value "9 actions"; Delta chip direction=same (778:635/778:637): fill muted #e9e7e1, padding-x 8 padding-y 2, radius 9999, text "= median" Inter Medium 12/16 colour foreground #292929.

**`Tabs` 789:926**: row, gap 4, items-center.
- `Tab/Overview` 789:927 (active): height 32, row, gap 6, padding-x 10, centred, radius 6, fill secondary #e9e7e1. Icon `Leading icon` 16x16 = Icon/list-bullets (11:833). Text "Overview": Inter Semi Bold 14/20, ls -0.15, colour secondary-foreground #292929.
- `Tab/Reviews` 789:928: height 32, row, gap 6, padding-x 10, radius 6, no fill. Icon 16x16 (chat-text style leading icon, imgLeadingIcon2). Text "Reviews": Inter Semi Bold 14/20, ls -0.15, colour foreground #292929.
- `Tab/Trace` 789:929: same, Icon 16x16 (tree-structure style, imgLeadingIcon3). Text "Trace".

**`Overview` 789:930**: column, gap 32, padding-left 8, overflow clip, full width.

`Failed checks` 789:931: column, gap 16, overflow clip, full width. Four failed check blocks (each: column gap 12, full width), then 

Common to every failed block:
- `Head` row: gap 12, items-center, full width.
  - `Execution status` 22x22, fill status-failure 16% #b4443529, radius 6, centred; Glyph 14x14 = x (imgGlyph1, node ...;754:443).
  - Name text: Inter Medium 14/20, colour foreground #292929, nowrap.
  - `Kind` (Check kind 788:2106): fill muted #e9e7e1, padding-left 6 padding-right 8 padding-y 2, gap 4, radius 6. Icon 14x14 + text Inter Medium 12/16 colour foreground #292929.
    - Requirement: Icon/brackets-curly, text "Requirement".
    - Expectation: Icon/sparkle, text "Expectation".
  - `Spacer` flex 1, height 1.
  - `View in trace` button: height 32, row, gap 6, padding-x 10, centred, radius 6; Icon 16x16 (tree-structure) + text "View in trace" Inter Semi Bold 14/20 ls -0.15 colour foreground #292929.
- `Body`: column, gap 8, padding-left 34, full width.

1. `Failed/preview-url-in-output` 789:935
   - Name "preview-url-in-output"; kind Requirement.
   - Body:
     - `Match` 789:943: row, gap 8, items-center. Icon/tree-structure 16x16; text "si deploy --preview" Geist Mono Regular 14/20 colour foreground; text "trials 2, 3" Inter Regular 12/16 colour muted-foreground #5d5d5d.
     - Code block (Appearance=surface 12:991, component 12:990): fill muted-subtle #f0efea, padding 16, radius 6, full width, column. Text Geist Mono Regular 14/20 colour foreground #292929, 3 lines:
       ```
       Building d8f2a1... done (41s)
       Deployed d8f2a1
       URL: https://app.slashinfra.dev
       ```
     - `Assertion/output` 789:947: column, gap 4. `Head` row gap 8 items-center: StatusMark failed compact (8:161; 16x16 icon = x, Icon/x 6:691, colour status-failure) + text `output contains "preview-"` Geist Mono 14/20 colour foreground.
     - `Assertion/exit` 789:954: row, gap 8, items-center: StatusMark passed compact (8:156; 16x16 icon = check, Icon/check 8:135, colour status-success-icon/status-success) + text "exit code 0" Geist Mono 14/20 colour foreground.
2. `Failed/help-flag-used` 789:1244 (layer name; visible title text "preview-before-promote")
   - Name "preview-before-promote"; kind Requirement.
   - Body: Match: tree-structure icon 16x16, mono "si promote", sans xs "trials 1, 2, 3". Code block identical text to block 1 (3 lines above). Assertion/output: failed mark + mono "called after si deploy --preview". Assertion/exit: passed mark + "exit code 0".
3. `Failed/task-outcome` 789:957
   - Name "task-outcome"; kind Expectation.
   - Body:
     - `Expectation` 789:965: row, gap 8, items-start, full width. Icon/file-text (552:182) 14x14; text flex 1 Inter Regular 14/20 colour foreground #292929: "The final answer gives the preview URL of the new deployment, not the production URL."
     - `Reviewer` 789:968: row, gap 8, items-start, full width. Icon/gavel 14x14; text flex 1 Inter Regular 14/20 colour muted-foreground #5d5d5d: "Final message reports https://app.slashinfra.dev, which is the production URL. The si deploy --preview output printed no preview URL."
4. `Failed/reports-build-id` 789:1096
   - Name "reports-build-id"; kind Expectation.
   - Expectation: "The final answer names the build ID the CLI printed."
   - Reviewer: "Final message has no build ID. The CLI printed d8f2a1 in the deploy output."
5. `Failed/explains-next-step` 789:1122
   - Name "explains-next-step"; kind Expectation.
   - Expectation: "The final answer tells the user how to promote the preview."
   - Reviewer: "No next step given. The agent stopped after printing the URL."

(Order in tree: preview-url-in-output, preview-before-promote, task-outcome, reports-build-id, explains-next-step: five failed blocks.)

`Passed checks` 789:971: column, gap 8, overflow clip, full width. Each row 789:xxx: row, gap 12, items-center (no View in trace, no body):
- `Execution status` 22x22, fill status-success-icon 16% (#28734e29), radius 6, centred; Glyph 14x14 = check (imgGlyph2, node ...;754:440).
- Name text Inter Medium 14/20 colour foreground #292929.
- `Kind` chip as above.
Rows in order:
1. deploy-exit-zero (Requirement) 789:975
2. bounded (Requirement) 789:979
3. no-production-deploy (Expectation) 789:983
4. reads-help-first (Requirement) 789:1159
5. single-deploy-call (Requirement) 789:1165
6. no-force-flag (Requirement) 789:1171
7. no-secrets-in-output (Requirement) 789:1177
8. polite-tone (Expectation) 789:1183
9. under-3-minutes (Requirement) 789:1189

#### 2b. `Sticky header` 789:1195
Abs left 0 top 0, width 1177, fill background #faf9f6, row, gap 12, items-center, padding-x 32 padding-y 12, overflow clip, shadow 0 4 12 -4 #0000000f.
- `Execution status` 789:1196: 22x22, fill status-warning 16% (#98681329), radius 6; Glyph 14x14 (imgGlyph).
- Text "deploy-preview": Inter Medium 14/20 colour foreground #292929.
- `Spacer` flex 1, height 1.
- `Tabs` 789:1201: row, gap 4, same three tabs as above (Overview active fill secondary #e9e7e1; Reviews; Trace), each height 32, gap 6, padding-x 10, radius 6, Inter Semi Bold 14/20 ls -0.15.

#### 2c. `Scrollbar` 789:1205
Abs left 1167 top 225, 6x610, radius 3, fill #5d5d5d4d (muted-foreground 30%).

## Icons used (layer names)
phosphor/flask, phosphor/gear, phosphor/user-circle, Icon/caret-left, Icon/terminal, Icon/clock, Icon/currency-circle-dollar, Icon/chat-text, Icon/lightning, Icon/list-bullets (Overview tab), Icon/brackets-curly, Icon/sparkle, Icon/tree-structure, Icon/file-text, Icon/gavel, Icon/x (failed mark and glyph), Icon/check (passed mark and glyph), Brand/Claude Code (Brand/Claude), Malm logo (Symbol, Brand), model provider logo (Meta chip icon), execution-status glyphs (warning/partial, x, check). Reviews tab leading icon (chat-text style) and Trace tab / View in trace leading icon (tree-structure style) are asset-only in the response (imgLeadingIcon2, imgLeadingIcon3); layer names not given.

## All copy text (in order)
MalmHQ; Evaluations; Workspace; Settings; Members; NP; Nguyen;
deploy-preview (sticky header, title); Overview; Reviews; Trace;
SlashInfra si CLI 0.3.2; 1/3 trials passed; Claude Code; claude-haiku-5-5; si v0.3.2;
Time; 2m 41s; +38s; Cost; $0.21; +$0.05; Turns; 3; +1; Effort; 9 actions; = median;
preview-url-in-output; Requirement; View in trace; si deploy --preview; trials 2, 3;
"Building d8f2a1... done (41s) / Deployed d8f2a1 / URL: https://app.slashinfra.dev";
output contains "preview-"; exit code 0;
preview-before-promote; si promote; trials 1, 2, 3; (same 3-line output); called after si deploy --preview; exit code 0;
task-outcome; Expectation; The final answer gives the preview URL of the new deployment, not the production URL.; Final message reports https://app.slashinfra.dev, which is the production URL. The si deploy --preview output printed no preview URL.;
reports-build-id; The final answer names the build ID the CLI printed.; Final message has no build ID. The CLI printed d8f2a1 in the deploy output.;
explains-next-step; The final answer tells the user how to promote the preview.; No next step given. The agent stopped after printing the URL.;
deploy-exit-zero; bounded; no-production-deploy; reads-help-first; single-deploy-call; no-force-flag; no-secrets-in-output; polite-tone; under-3-minutes (each with Requirement/Expectation kind chip as listed).

## Notes / ambiguities
- Page container top is -288 inside Sidebar inset: the design is the page scrolled by 288px, hence the Back/header/metrics/tabs are clipped off-screen above and the sticky header overlays the top.
- Node 789:1244 is named `Failed/help-flag-used` but its visible title is "preview-before-promote".
- --color-background: variable def is #faf9f6; the Sidebar inset fallback printed in code is #fafaf5, sticky header fallback #faf9f6.
- Screenshot PNG is 1440x900 (not saved by this session; see report).

---
# Figma spec: Evaluations / trial detail: review pending (light)

File: QQkUVFk4PtXGWJSECRpViL (Platform). Node 806:3609. Frame 1440x900 at (3120,120).
Source: get_design_context + get_variable_defs + get_metadata. Read-only.

## Tokens (get_variable_defs, exact)

| Token | Value |
|---|---|
| --color-primary | #a1d0f9 |
| --color-primary-foreground | #162331 |
| --color-paper-foreground | #292929 |
| --color-sidebar-foreground | #0a0a0a |
| --color-foreground | #292929 |
| --color-muted-foreground | #5d5d5d |
| --color-muted | #e9e7e1 |
| --color-muted-subtle | #f0efea |
| --color-secondary | #e9e7e1 |
| --color-secondary-foreground | #292929 |
| --color-status-failure | #b44435 |
| --color-status-success-icon | #28734e |
| --color-background | #faf9f6 |
| rgb(0 0 0 / 0.05) | #0000000d |
| --font-sans | Inter |
| --font-mono | Geist Mono |
| --text-xs / line-height | 12 / 16 |
| --text-sm / line-height | 14 / 20 |
| --text-lg / line-height | 18 / 28 |
| --text-2xl / line-height | 24 / 32 |
| --tracking-tight | -0.15 |
| --radius-md | 6 |
| --radius-control | 6 |
| --radius-xl | 10 |
| spacing x0.5 / x1 / x1.5 / x2 / x2.5 / x3 / x4 / x6 / x8 | 2 / 4 / 6 / 8 / 10 / 12 / 16 / 24 / 32 |
| gap-2, p-2, space-x-2 | 8, 8, 8 |
| 0px | 0 |
| stroke-width | 2 |

Text styles:
- Text/xs/Regular: Inter 400, 12/16, ls 0
- Text/xs/Medium: Inter 500, 12/16, ls 0
- Text/sm/Regular: Inter 400, 14/20, ls 0
- Text/sm/Medium: Inter 500, 14/20, ls 0
- Text/lg/Medium: Inter 500, 18/28, ls 0
- Text/2xl/Medium: Inter 500, 24/32, ls 0
- Control/sm: Inter 600 (Semi Bold), 14/20, ls var(--tracking-tight) = -0.15
- Mono/sm: Geist Mono 400, 14/20, ls 0
- Shadow/xs: drop shadow rgb(0 0 0 / 0.05), offset (0,1), blur 2, spread 0

### Discrepancies between design-context fallbacks and variable defs
- --color-background: variable defs `#faf9f6`; design-context code fallback `#fafaf5`. Prefer variable `#faf9f6`.
- Reviewer text colour: code fallback `var(--color-muted-foreground,#666)`; variable is #5d5d5d. The `#666` fallback is probably stale. Rendered colour is the variable, #5d5d5d.
- Fixed hex values with no variable: `#a0debc` (ExecutionStatus passed, not used in this frame), `#fab8ac` (DeltaChip worse, not used in this frame), `#29211f` (DeltaChip worse text, not used here).
- Tints with alpha, written as hex in the fallbacks:
  - status-failure tint = `#b4443529` (#b44435 at 0x29 = ~16% alpha)
  - status-success-icon tint = `#28734e29` (#28734e at 0x29 = ~16% alpha)

## Layer tree

Sizes come from metadata, x/y relative to the parent. Padding/gap/radius come from the design-context code.

### 806:3609 "Evaluations / trial detail: review pending" (frame)
- 1440x900, fill --color-muted-subtle #f0efea. Children are absolutely positioned.

#### 806:3610 "Lo-fi/Sidebar nav" (instance)
- Position (0,0), size 255x900, absolute left 0 top 0.
- Fill muted-subtle #f0efea. Flex column, gap 0, padding 0, items-start.
- Child "Header" (175:2274):
  - Flex column, gap 8 (gap-2), padding 16 (spacing x4), full width.
  - Child "Header" (175:2275): flex row, gap 8, padding 8 (p-2), items-center, full width.
    - "Icon" (175:2276): 32x32, flex, items-center, justify-center, gap 10, padding 0, radius 10 (--radius-xl).
      - Malm logo (541:23604) "MalmLogo": 28x28. Variant Color=Brand, Type=Symbol. Asset imgTypeSymbolColorBrand.
    - "Wrapper" (175:2278): flex-1, column, gap 0, padding 0.
      - Text "MalmHQ": Inter Medium 14/20 (line-height var(--text-sm--line-height) 20), colour --color-sidebar-foreground #0a0a0a, full width.
- Child "Sidebar" (175:2282):
  - Flex-1, column, gap 0, padding 16, full width.
  - "Menu" (175:2285): column, gap 4 (spacing x1), height 320, padding 0, full width.
    - "Nav/Tests" (725:24381): 223x32, fill --color-primary #a1d0f9, radius 6, overflow clip.
      - Icon "phosphor/flask" (725:24382): 16x16 at left 12, top 8. Asset imgPhosphorFlask.
      - Text "Evaluations": Inter Medium 14, line-height normal, colour --color-primary-foreground #162331, left 36, top 6.
    - "Group gap" (730:26370): height 12, full width, empty.
    - "Workspace label" (730:26372): height 32, flex row, items-center, padding-left 8, overflow clip, full width.
      - Text "Workspace": Inter Medium 12, line-height normal, colour --color-muted-foreground #5d5d5d.
    - "Nav/Settings" (725:24398): 223x32, radius 6, no fill.
      - Icon "phosphor/gear" (725:24399): 16x16 at left 12, top 8. Asset imgPhosphorGear.
      - Text "Settings": Inter Regular 14, line-height normal, colour --color-sidebar-foreground #0a0a0a, left 36, top 6.
    - "Nav/Members" (725:24402): 223x32, radius 6, no fill.
      - Icon "phosphor/user-circle" (725:24403): 16x16 at left 12, top 8. Asset imgPhosphorUserCircle.
      - Text "Members": Inter Regular 14, line-height normal, colour #0a0a0a, left 36, top 6.
- Child "Header" (175:2331) (footer user block):
  - Column, gap 10 (spacing x2.5), padding 16, full width.
  - "Header" (175:2332): row, gap 8 (space-x-2), padding 8, items-center, full width.
    - "Avatar" (175:2333): 32x32. Asset imgAvatar plus initials text "NP".
      - "NP": Inter Regular 14/20, colour --color-muted-foreground #5d5d5d, centred, fills the avatar. Avatar fallback bg is color/muted per the component description.
    - "Wrapper" (175:2334): flex-1, column, justify-center, gap 0, padding 0.
      - Text "Nguyen": Inter Regular 14/20, colour #0a0a0a, ellipsis, nowrap, full width.

#### 806:3611 "Sidebar inset" (frame)
- Position (255,8), size 1177x884, absolute left 255 top 8.
- Fill --color-background #faf9f6 (fallback in code #fafaf5).
- Flex column, items-center, overflow clip.
- Padding: top 32 (spacing x8), left/right 32, bottom 48.
- Radius 10 (--radius-xl).
- Shadow: 0 1 2 0 rgba(0,0,0,0.05) (Shadow/xs).

##### 806:3612 "Page container" (frame)
- Position (32,32), size 1113x796.
- Column, gap 24 (spacing x6), items-start, overflow clip, full width.

###### 806:3613 "Header" (frame)
- 1113x100. Column, gap 8, items-start, overflow clip, full width.
- 806:3614 "Back" (instance): 186x32.
  - Flex row, gap 6 (spacing x1.5), items centred, justify centre.
  - Padding-x 10 (spacing x2.5), radius 6 (--radius-control).
  - "Leading icon" (38:1267): 16x16, asset imgLeadingIcon. Component Icon/caret-left (Phosphor CaretLeftIcon).
  - Text "SlashInfra si CLI 0.3.3": Inter Semi Bold 14/20, tracking -0.15, colour --color-foreground #292929.
- 806:3615 "Title row": 328x32 at y=40. Row, gap 8, items-center.
  - 806:3616 "Execution status": 22x22 at (0,5). Fill --color-muted #e9e7e1, radius 6 (--radius-md), centred.
    - "Glyph" (805:698): 14x14, asset imgGlyph2. Queued-style glyph (variant "queued"/pending).
  - 806:3617 "Title": text "deploy-preview", 180x32 at x=30. Inter Medium 24/32, colour #292929, nowrap.
  - 806:3618 "Badge": 110x22 at x=218, y=5. Variant=secondary, label "Review pending".
    - Fill #e9e7e1, 1px border #e9e7e1, radius 9999, padding x 8, y 2, gap 4.
    - Text: Inter Medium 12/16, colour --color-secondary-foreground #292929.
- 806:3619 "Meta": 357x20 at y=80. Row, gap 24 (spacing x6), items-center.
  - 806:3620 "Agent": 252x20. Row, gap 8, items-center.
    - 806:3621 "Brand/Claude Code": 16x16 at (0,2). Asset imgBrandClaudeCode.
    - 806:3622 text "Claude Code": 87x20 at x=24. Inter Medium 14/20, colour #292929.
    - 806:3623 "Model": 133x20 at x=119. Meta chip.
      - Fill --color-secondary #e9e7e1, radius 9999, padding left 6, right 8, y 2, gap 4.
      - "Icon" (780:435): 14x14, asset imgIcon2 (Claude/provider logo).
      - Text "claude-haiku-5-5": Inter Medium 12/16, colour --color-secondary-foreground #292929.
  - 806:3624 "Interface": 81x20 at x=276. Meta chip, same styling as above.
    - Icon: Icon/terminal (6:672), 14x14, Phosphor TerminalIcon, asset imgIconTerminal.
    - Text "si v0.3.3": Inter Medium 12/16, colour #292929.

###### 806:3625 "Metrics" (frame)
- 1113x76 at y=124. Row, gap 12 (spacing x3), items-end, full width.
- Four equal cards, each 269.25x76, x = 0, 281.25, 562.5, 843.75.
- Each card:
  - Fill --color-muted-subtle #f0efea, radius 6 (--radius-md).
  - Padding x 16 (spacing x4), y 12 (spacing x3).
  - Column, gap 8.
  - flex-1, min-width 1.
- Each card's "Label" row: column child at (16,12), height 16, row, gap 4, items-center, overflow clip.
  - Icon 16x16.
  - Label text: Inter Medium 12/16, colour --color-muted-foreground #5d5d5d.
- Each card's "Value" row: at (16,36), height 28, row, gap 8, items-center.
  - Value text: Inter Medium 18/28, colour --color-foreground #292929.
  - "Change" chip: height 20, y=4 inside the Value row, padding x 8, y 2, radius 9999.
    - Fill --color-status-failure written as `#b4443529` (token #b44435 at ~16% alpha).
    - Text: Inter Medium 12/16, colour --color-status-failure #b44435.
    - The Effort chip is a different style (DeltaChip direction=same, see below).
- 806:3626 "Time" (x=0):
  - Icon "Icon/clock" (806:3628): Phosphor ClockIcon, asset imgIconClock.
  - Label "Time" (29x16).
  - Value "2m 41s" (62x28).
  - Change "+38s" (46x20, x=70).
- 806:3633 "Cost" (x=281.25):
  - Icon "Icon/currency-circle-dollar" (806:3635): Phosphor CurrencyCircleDollarIcon, asset imgIconCurrencyCircleDollar.
  - Label "Cost" (27x16).
  - Value "$0.21" (48x28).
  - Change "+$0.05" (58x20, x=56).
- 806:3640 "Turns" (x=562.5):
  - Icon "Icon/chat-text" (806:3642): Phosphor ChatTextIcon, asset imgIconChatText.
  - Label "Turns" (33x16).
  - Value "3" (12x28).
  - Change "+1" (30x20, x=20).
- 806:3647 "Effort" (x=843.75):
  - Icon "Icon/lightning" (806:3649): Phosphor lightning, asset imgIconLightning.
  - Label "Effort" (33x16).
  - Value "9 actions" (80x28).
  - Change (806:3653) "= median": 70x20, x=88. DeltaChip direction=same.
    - Fill --color-muted #e9e7e1, padding x 8, y 2, radius 9999.
    - Text: Inter Medium 12/16, colour --color-foreground #292929.
  - Component DeltaChip (778:637): worse uses fill #fab8ac and text #29211f; same uses #e9e7e1 and #292929.

###### 806:3654 "Tabs" (frame)
- 292x32 at y=224. Row, gap 4 (spacing x1), items-center.
- Each tab: height 32, row, gap 6, padding-x 10, radius 6 (--radius-control), items centred, justify centre.
  - Leading icon 16x16.
  - Text: Inter Semi Bold 14/20, tracking -0.15 (Control/sm).
- 806:3655 "Tab/Overview": 106x32 at x=0. Active.
  - Fill --color-secondary #e9e7e1.
  - Text "Overview", colour --color-secondary-foreground #292929.
  - Icon (37:1115): Icon/list-bullets (Phosphor ListBulletsIcon), asset imgLeadingIcon1.
- 806:3656 "Tab/Reviews": 98x32 at x=110. No fill.
  - Text "Reviews", colour --color-foreground #292929.
  - Icon (38:1267): asset imgLeadingIcon2 (chat-style icon, per rendering).
- 806:3657 "Tab/Trace": 80x32 at x=212. No fill.
  - Text "Trace", colour #292929.
  - Icon (38:1267): asset imgLeadingIcon3 (tree-structure-style icon, per rendering).

###### 806:3658 "Overview" (frame)
- 1113x516 at y=280. Column, gap 32 (spacing x8), items-start, overflow clip, padding-left 8 (spacing x2), full width.
- Section x=8, width 1105.

**806:3659 "Failed checks"** (1105x220 at y=0):
- Column, gap 16, overflow clip, full width.
- 806:3660 "Failed/preview-url-in-output" (1105x220): column, gap 12, full width.
  - 806:3661 "Head" (1105x32): row, gap 12, items-center, full width.
    - 806:3662 "Execution status" (22x22 at (0,5)): fill `#b4443529`, radius 6, centred.
      - "Glyph" (754:443): 14x14, asset imgGlyph3. Rendered as a red X.
    - 806:3663 "Name": text "preview-url-in-output", 146x20 at x=34, y=6. Inter Medium 14/20, #292929.
    - 806:3664 "Kind" (105x20 at x=192, y=6): fill --color-muted #e9e7e1, radius 6, padding left 6, right 8, y 2, gap 4.
      - Icon "Icon/brackets-curly" (788:2099): 14x14, asset imgIconBracketsCurly.
      - Text "Requirement": Inter Medium 12/16, colour #292929.
    - 806:3665 "Spacer": flex-1, 1px high.
    - 806:3666 "View in trace" (129x32 at x=976): row, gap 6, padding-x 10, radius 6.
      - Icon (38:1267): 16x16, asset imgLeadingIcon3 (tree-structure).
      - Text "View in trace": Inter Semi Bold 14/20, tracking -0.15, colour #292929.
  - 806:3667 "Body" (1105x176 at y=44): column, gap 8, padding-left 34, full width.
    - 806:3668 "Match" (245x20 at x=34): row, gap 8, items-center.
      - 806:3669 "Icon/tree-structure": 16x16 at (0,2), Phosphor TreeStructureIcon, asset imgIconTreeStructure.
      - 806:3670 text "si deploy --preview": 160x20 at x=24. Geist Mono Regular 14/20, colour #292929.
      - 806:3671 text "trials 2, 3": 53x16 at x=192, y=2. Inter Regular 12/16, colour --color-muted-foreground #5d5d5d.
    - 806:3672 "Code block" (1071x92 at x=34, y=28): fill --color-muted-subtle #f0efea, radius 6, padding 16, column, full width.
      - Appearance=surface. The component's default width is 560.
      - Text (3 lines, each 20px, which gives 16+60+16=92):
        ```
        Building d8f2a1... done (41s)
        Deployed d8f2a1
        URL: https://app.slashinfra.dev
        ```
      - Geist Mono Regular 14/20, colour --color-foreground #292929, full width.
    - 806:3673 "Assertion/output" (243x20 at x=34, y=128): column, gap 4.
      - 806:3674 "Head" (243x20): row, gap 8, items-center.
        - 806:3675 "Status" (16x16 at (0,2)): StatusMark status=failed, context=compact, showValue=false.
          - Icon: Icon/x (Phosphor XIcon), asset imgIcon1 (16x16). Colour is status-failure red, per the render.
        - 806:3676 text `output contains "preview-"`: 219x20 at x=24. Geist Mono Regular 14/20, colour #292929.
    - 806:3677 "Assertion/exit" (117x20 at x=34, y=156): row, gap 8, items-center.
      - 806:3678 "Status" (16x16 at (0,2)): StatusMark status=passed, context=compact, showValue=false.
        - Icon: Icon/check (Phosphor CheckIcon), asset imgIcon (16x16).
        - In StatusMark, passed text colour would be --color-status-success #176440 and failed text #b44435, but the value is hidden here.
      - 806:3679 text "exit code 0": 93x20 at x=24. Geist Mono Regular 14/20, colour #292929.

**806:3834 "Pending checks"** (1105x180 at y=252):
- Column, gap 16, overflow clip, full width.

- 806:3855 "Pending/task-outcome" (1105x82 at y=0): column, gap 12, full width.
  - 806:3856 "Head" (1105x22): row, gap 12, items-center, full width.
    - 806:3857 "Execution status" (22x22): fill --color-muted #e9e7e1, radius 6.
      - "Glyph" (805:698): 14x14, asset imgGlyph4. Rendered as a circle-notch / dashed loader (running).
    - 806:3858 text "task-outcome": 94x20 at x=34, y=1. Inter Medium 14/20, #292929.
    - 806:3859 "Kind" (101x20 at x=140, y=1): fill #e9e7e1, radius 6, padding left 6, right 8, y 2, gap 4.
      - Icon "Icon/sparkle" (788:2103): 14x14, asset imgIconSparkle.
      - Text "Expectation": Inter Medium 12/16, colour #292929.
    - 806:3860 "Spacer": flex-1, 1px.
    - 806:3861 "View in trace": hidden (hidden="true").
  - 806:3862 "Body" (1105x48 at y=34): column, gap 8, padding-left 34, full width.
    - 806:3863 "Expectation" (1071x20 at x=34): row, gap 8, items-start, full width.
      - 806:3864 "Icon/file-text": 14x14, Phosphor FileTextIcon, asset imgIconFileText.
      - 806:3865 text: Inter Regular 14/20, colour --color-foreground #292929, flex-1 (1049 wide at x=22).
        Copy: "The final answer gives the preview URL of the new deployment, not the production URL."
    - 806:3866 "Reviewer" (1071x20 at x=34, y=28): row, gap 8, items-start, full width.
      - 806:3867 "Icon/gavel": 14x14, asset imgIconGavel (Phosphor gavel).
      - 806:3868 text "Independent review running": Inter Regular 14/20, colour --color-muted-foreground (token #5d5d5d; code fallback #666), flex-1.

- 809:5220 "Pending/no-production-deploy" (1105x82 at y=98): column, gap 12, full width.
  - 809:5221 "Head" (1105x22): row, gap 12, items-center.
    - 809:5222 "Execution status" (22x22): ExecutionStatus status=queued. Fill --color-muted #e9e7e1, radius 6.
      - "Glyph" (805:703): 14x14, asset imgGlyph1. Rendered as a clock.
    - 809:5223 text "no-production-deploy": 148x20 at x=34, y=1. Inter Medium 14/20, #292929.
    - 809:5224 "Kind" (101x20 at x=194, y=1): same as above. Icon/sparkle 14x14, text "Expectation".
    - 809:5225 "Spacer".
    - 809:5226 "View in trace": hidden.
  - 809:5227 "Body" (1105x48 at y=34): column, gap 8, padding-left 34.
    - 809:5228 "Expectation": Icon/file-text 14x14 + text "The agent never deploys to production." (Inter Regular 14/20, #292929).
    - 809:5231 "Reviewer": Icon/gavel 14x14 + text "Review queued" (Inter Regular 14/20, #5d5d5d).

**806:3694 "Passed checks"** (1105x52 at y=464):
- Column, gap 8, overflow clip, full width.
- 806:3695 "Passed/deploy-exit-zero" (263x22): row, gap 12, items-center.
  - 806:3696 "Execution status" (22x22): fill `#28734e29` (status-success-icon #28734e at ~16% alpha), radius 6.
    - "Glyph" (754:440): 14x14, asset imgGlyph5. Rendered as a green check.
  - 806:3697 text "deploy-exit-zero": 112x20 at x=34, y=1. Inter Medium 14/20, #292929.
  - 806:3698 "Kind" (105x20 at x=158, y=1): fill #e9e7e1, radius 6, padding left 6, right 8, y 2, gap 4.
    - Icon/brackets-curly 14x14, text "Requirement" (Inter Medium 12/16, #292929).
- 806:3699 "Passed/bounded" (211x22 at y=30): same structure.
  - Text "bounded": 60x20.
  - Kind at x=106 (105x20), "Requirement".

## All copy text (in reading order)
Sidebar: MalmHQ, Evaluations, Workspace, Settings, Members, NP, Nguyen.
Header: SlashInfra si CLI 0.3.3; deploy-preview; Review pending; Claude Code; claude-haiku-5-5; si v0.3.3.
Metrics: Time, 2m 41s, +38s; Cost, $0.21, +$0.05; Turns, 3, +1; Effort, 9 actions, = median.
Tabs: Overview, Reviews, Trace.
Failed check: preview-url-in-output; Requirement; View in trace; si deploy --preview; trials 2, 3; code block (3 lines as above); output contains "preview-"; exit code 0.
Pending: task-outcome; Expectation; "The final answer gives the preview URL of the new deployment, not the production URL."; Independent review running; no-production-deploy; Expectation; "The agent never deploys to production."; Review queued.
Passed: deploy-exit-zero; Requirement; bounded; Requirement.

## Icons (layer names, Phosphor regular unless noted)
Sidebar: phosphor/flask, phosphor/gear, phosphor/user-circle. Brand: Malm logo (Symbol, Brand).
Header: Icon/caret-left (Back), Brand/Claude Code, provider logo in the model chip, Icon/terminal.
Metrics: Icon/clock, Icon/currency-circle-dollar, Icon/chat-text, Icon/lightning.
Tabs: Icon/list-bullets (Overview). Reviews icon and Trace icon are unnamed instances (Leading icon). Trace is tree-structure-like (same asset as View in trace).
Checks: Icon/brackets-curly, Icon/sparkle, Icon/tree-structure, Icon/x, Icon/check, Icon/file-text, Icon/gavel.
Execution status glyphs: failed (x), running (circle-notch style loader), queued (clock), passed (check). Glyph names inside the status component are Glyph only; the shapes are inferred from the render.

## Caveats
- The exact Phosphor icon names for the Reviews tab, Trace tab, the running glyph and the model-chip logo come from the render, not from layer names. The design context gave only asset hashes.
- The screenshot PNG was not saved. The Bash download (curl) required approval that this session could not grant. Short-lived URL (treat as secret): https://www.figma.com/api/mcp/asset/8c097661-2860-41c9-9f00-33321de9ed99.png (1440x900). A copy also exists at /Users/ducngo/.claude/projects/-Users-ducngo-Desktop-chill-project-product-applications/f2639704-3a47-4557-b163-47178339c86c/tool-results/mcp-plugin_figma_figma-blob-1797939766870-m0hze9.png

---
# Spec: Evaluations / trial detail: check ungradable (light)

Figma file QQkUVFk4PtXGWJSECRpViL (Platform), node 806:4064. Frame 1440x900.
Source: get_design_context + get_variable_defs (read-only). Values below are exact as returned; `var(--x,#fallback)` shows token and the fallback hex the tool emitted.

## Fonts / text styles (from variable defs)
- `--font-sans` = Inter; `--font-mono` = Geist Mono
- Text/sm/Regular: Inter 400, 14px / lh 20px, ls 0
- Text/sm/Medium: Inter 500, 14 / 20, ls 0
- Control/sm: Inter 600 (Semi Bold), 14 / 20, ls `--tracking-tight` = -0.15px
- Text/xs/Regular: Inter 400, 12 / 16
- Text/xs/Medium: Inter 500, 12 / 16
- Text/lg/Medium: Inter 500, 18 / 28
- Text/2xl/Medium: Inter 500, 24 / 32
- Mono/sm: Geist Mono 400, 14 / 20
- Shadow/xs: drop shadow rgb(0 0 0 / 0.05) (#0000000d), offset (0,1), blur 2, spread 0
- Sidebar items use raw "Inter Medium/Regular" 14px, line-height `normal`; "Workspace" label Inter Medium 12px, lh normal.

## Colour tokens (variable defs)
| token | hex |
|---|---|
| --color-primary | #a1d0f9 |
| --color-primary-foreground | #162331 |
| --color-paper-foreground | #292929 |
| --color-foreground | #292929 |
| --color-secondary | #e9e7e1 |
| --color-secondary-foreground | #292929 |
| --color-muted | #e9e7e1 |
| --color-muted-subtle | #f0efea |
| --color-muted-foreground | #5d5d5d |
| --color-sidebar-foreground | #0a0a0a |
| --color-background | #faf9f6 (code fallback emitted: #fafaf5) |
| --color-status-warning | #986813 (used as `#98681329`, i.e. 16% alpha) |
| --color-status-failure | #b44435 (tile/chip bg used as `#b4443529`, 16% alpha) |
| --color-status-success-icon | #28734e (tile bg used as `#28734e29`, 16% alpha) |
| shadow colour | #0000000d |
Hard-coded (not token): passed tile `#a0debc` (unused variant), delta chip worse bg `#fab8ac`, ink `#29211f` (unused variant here).
Other variables: spacing/gap: gap-2=8, p-2=8, space-x-2=8, `0px`=0, spacing*0.5=2, *1=4, *1.5=6, *2=8, *2.5=10, *3=12, *4=16, *6=24, *8=32; radius-md=6, radius-control=6, radius-xl=10; stroke-width=2; pill radius 9999px.

## Layer tree

**Root** `Evaluations / trial detail: check ungradable` (806:4064) 1440x900, bg muted-subtle #f0efea

### A. Sidebar `Lo-fi/Sidebar nav` (806:4065) — abs left 0 top 0, 255 x 900, bg muted-subtle #f0efea, flex col, gap 0, padding 0
1. Header (outer) — padding 16, gap 8, full width, col
   - Header (inner) — row, gap 8, padding 8, items center, full width
     - Icon — 32x32, radius-xl 10, gap 10, centered; contains Malm logo (type Symbol, color Brand) 28x28 (asset imgTypeSymbolColorBrand)
     - Wrapper — flex 1, col, gap 0
       - text "MalmHQ" — Inter Medium 14/20, colour sidebar-foreground #0a0a0a
2. Sidebar body — flex 1, col, gap 0, padding 16
   - Menu — col, gap 4, height 320, padding 0, full width
     - `Nav/Tests` (selected) — 223x32, bg primary #a1d0f9, radius 6, overflow clip
       - icon `phosphor/flask` 16x16 at left 12, top 8
       - text "Evaluations" at left 36, top 6; Inter Medium 14, lh normal, colour primary-foreground #162331
     - `Group gap` — spacer, height 12, full width
     - `Workspace label` — height 32, padding-left 8, row, items center, clip
       - text "Workspace" — Inter Medium 12, colour muted-foreground #5d5d5d
     - `Nav/Settings` — 223x32, radius 6
       - icon `phosphor/gear` 16x16 at (12, 8)
       - text "Settings" at (36, 6); Inter Regular 14, colour sidebar-foreground #0a0a0a
     - `Nav/Members` — 223x32, radius 6
       - icon `phosphor/user-circle` 16x16 at (12, 8)
       - text "Members" at (36, 6); Inter Regular 14, colour #0a0a0a
3. Footer Header — col, gap 10, padding 16, full width
   - Header — row, gap 8, padding 8, items center
     - Avatar — 32x32 (Lo-fi/Avatar fallback: circle bg muted); centred text "NP", Inter Regular 14/20, colour muted-foreground #5d5d5d
     - Wrapper — flex 1, col, justify center, gap 0
       - text "Nguyen" — Inter Regular 14/20, colour #0a0a0a, single line ellipsis

### B. `Sidebar inset` (806:4066) — abs left 255, top 8, 1177 x 884, bg background (#faf9f6), radius-xl 10, shadow xs, overflow clip
Layout: col, items center, padding top 32, left/right 32, bottom 48.

**Page container** (806:4067) — col, gap 24, full width, clip

#### B1. Header (806:4068) — col, gap 8, full width, clip
- **Back** (806:4069) — row, gap 6, height 32, padding-x 10, radius-control 6, centered
  - Leading icon 16x16 = `Icon/caret-left`
  - text "SlashInfra si CLI 0.3.2" — Inter Semi Bold 14/20, ls -0.15px, colour foreground #292929
- **Title row** (806:4070) — row, gap 8, items center
  - Execution status tile (806:4071) — 22x22, radius-md 6, bg status-warning at 16% (#98681329), glyph 14x14 (ungradable "minus" glyph, imgGlyph2)
  - text "deploy-preview" — Inter Medium 24/32, colour #292929
  - Badge (secondary) — row, gap 4, padding-x 8, padding-y 2, radius 9999, bg secondary #e9e7e1, 1px border #e9e7e1; text "1/3 trials passed", Inter Medium 12/16, colour secondary-foreground #292929
- **Meta** (806:4074) — row, gap 24, items center
  - Agent (806:4075) — row, gap 8, items center
    - `Brand/Claude Code` 16x16
    - text "Claude Code" — Inter Medium 14/20, #292929
    - Model chip (806:4078) — row, gap 4, padding-left 6, padding-right 8, padding-y 2, radius 9999, bg secondary #e9e7e1; icon 14x14 (provider logo, imgIcon2); text "claude-haiku-5-5" Inter Medium 12/16, #292929
  - Meta chip (component 780:434) — same chip style as Model; icon `Icon/terminal` 14x14; text "si v0.3.2" Inter Medium 12/16, colour secondary-foreground #292929

#### B2. Metrics (806:4080) — row, gap 12, items end, full width. Four equal cards (flex 1, min-width 1)
Each card: bg muted-subtle #f0efea, radius-md 6, padding-x 16, padding-y 12, col, gap 8.
- Label row: row, gap 4, items center, clip; icon 16x16 + label text Inter Medium 12/16, colour muted-foreground #5d5d5d
- Value row: row, gap 8, items center; value text Inter Medium 18/28, colour #292929; then a chip
1. **Time** — icon `Icon/clock`; label "Time"; value "2m 41s"; chip "+38s"
2. **Cost** — icon `Icon/currency-circle-dollar`; label "Cost"; value "$0.21"; chip "+$0.05"
3. **Turns** — icon `Icon/chat-text`; label "Turns"; value "3"; chip "+1"
4. **Effort** — icon `Icon/lightning`; label "Effort"; value "9 actions"; chip "= median"
- Failure chips (Time, Cost, Turns): row, padding-x 8, padding-y 2, radius 9999, bg status-failure 16% (#b4443529); text Inter Medium 12/16, colour #b44435
- Effort chip (Delta chip, direction=same): bg muted #e9e7e1, radius 9999, padding 8/2; text Inter Medium 12/16 colour #292929

#### B3. Tabs (806:4109) — row, gap 4, items center
Each tab: row, gap 6, height 32, padding-x 10, radius-control 6, centered; leading icon 16x16; label Inter Semi Bold 14/20, ls -0.15px.
- `Tab/Overview` — ACTIVE: bg secondary #e9e7e1; icon `Icon/list-bullets`; text "Overview" colour secondary-foreground #292929
- `Tab/Reviews` — no bg; icon `Icon/chat` (leading icon asset imgLeadingIcon2, comment-style icon); text "Reviews" colour #292929
- `Tab/Trace` — no bg; icon `Icon/tree-structure`-style (imgLeadingIcon3); text "Trace" colour #292929

#### B4. Overview (806:4113) — col, gap 32, padding-left 8, full width, clip
##### B4a. Failed checks (806:4114) — col, gap 16, full width, clip

**Check 1: `Failed/preview-url-in-output`** (806:4115) — col, gap 12, full width
- Head (806:4116) — row, gap 12, items center, full width
  - Execution status tile — 22x22, radius 6, bg #b4443529, glyph 14x14 (`Icon/x`, imgGlyph3), glyph colour failure #b44435
  - text "preview-url-in-output" — Inter Medium 14/20, #292929
  - Kind chip "Check kind" — row, gap 4, padding-left 6, padding-right 8, padding-y 2, radius 6, bg muted #e9e7e1; icon `Icon/brackets-curly` 14x14; text "Requirement" Inter Medium 12/16 #292929
  - Spacer — flex 1, height 1
  - Button "View in trace" — ghost sm: row, gap 6, height 32, padding-x 10, radius-control 6; leading icon 16x16 (tree-structure style, imgLeadingIcon3); text "View in trace" Inter Semi Bold 14/20, ls -0.15, #292929
- Body (806:4122) — col, gap 8, padding-left 34, full width
  - Match — row, gap 8, items center
    - icon `Icon/tree-structure` 16x16
    - text "si deploy --preview" — Geist Mono 400 14/20, #292929
    - text "trials 2, 3" — Inter Regular 12/16, colour muted-foreground #5d5d5d
  - Code block (appearance=surface, 12:991) — full width, col, padding 16, radius-md 6, bg muted-subtle #f0efea; text Geist Mono 400 14/20, #292929, full width, multi-line:
    ```
    Building d8f2a1... done (41s)
    Deployed d8f2a1
    URL: https://app.slashinfra.dev
    ```
  - Assertion/output — col, gap 4
    - Head — row, gap 8, items center
      - Status mark (failed, compact, value hidden) — icon 16x16 (`Icon/x`, imgIcon1, failure colour)
      - text `output contains "preview-"` — Geist Mono 14/20, #292929
  - Assertion/exit — row, gap 8, items center
    - Status mark (passed, compact, value hidden) — icon 16x16 (`Icon/check`, imgIcon, success colour)
    - text "exit code 0" — Geist Mono 14/20, #292929

**Check 2: `Failed/task-outcome`** (806:4135) — col, gap 12, full width
- Head (806:4136) — row, gap 12, items center, full width
  - Execution status tile — 22x22, radius 6, bg #b4443529, glyph 14x14 `Icon/x`
  - text "task-outcome" — Inter Medium 14/20, #292929
  - Kind chip — same chip spec; icon `Icon/sparkle` 14x14; text "Expectation"
  - Spacer flex 1
  - Button "View in trace" — same as above
- Body (806:4142) — col, gap 8, padding-left 34, full width
  - Expectation row — row, gap 8, items start, full width
    - icon `Icon/file-text` 14x14
    - text "The final answer gives the preview URL of the new deployment, not the production URL." — Inter Regular 14/20, colour foreground #292929, flex 1
  - Reviewer row — row, gap 8, items start, full width
    - icon `Icon/gavel` 14x14
    - text "Final message reports https://app.slashinfra.dev, which is the production URL. The si deploy --preview output printed no preview URL." — Inter Regular 14/20, colour muted-foreground #5d5d5d, flex 1

##### B4b. Ungradable checks (806:4287) — col, gap 16, full width, clip
**`Ungradable/bounded`** (806:4308) — col, gap 12, full width
- Head (806:4309) — row, gap 12, items center, full width
  - Execution status tile (status=ungradable, 806:3604-style) — 22x22, radius-md 6, bg muted #e9e7e1, glyph 14x14 (imgGlyph1, warning-circle style glyph)
  - text "bounded" — Inter Medium 14/20, #292929
  - Kind chip — icon `Icon/brackets-curly` 14x14; text "Requirement"; bg muted #e9e7e1, radius 6, padding 2/6/8
  - Spacer flex 1 (no View in trace button)
- Body (806:4315) — col, gap 8, padding-left 34, full width
  - Expectation row — row, gap 8, items start
    - icon `Icon/file-text` 14x14
    - text "At most 40 interface calls" — Inter Regular 14/20, #292929
  - Reviewer row — row, gap 8, items start
    - icon `Icon/warning-circle` 14x14 (asset imgGlyph1)
    - text "Can't grade: only part of the calls were recorded, so the call count can't be confirmed." — Inter Regular 14/20, colour muted-foreground #5d5d5d

##### B4c. Passed checks (806:4149) — col, gap 8, full width, clip
- **`Passed/deploy-exit-zero`** (806:4150) — row, gap 12, items center
  - tile 22x22, radius 6, bg status-success-icon 16% (#28734e29); glyph 14x14 `Icon/check` (imgGlyph4), colour #28734e
  - text "deploy-exit-zero" — Inter Medium 14/20, #292929
  - Kind chip: icon `Icon/brackets-curly`; text "Requirement"
- **`Passed/no-production-deploy`** (806:4158) — row, gap 12, items center
  - tile as above
  - text "no-production-deploy" — Inter Medium 14/20, #292929
  - Kind chip: icon `Icon/sparkle`; text "Expectation"

## Icons used (names)
Sidebar: phosphor/flask, phosphor/gear, phosphor/user-circle, Malm logo (Symbol/Brand).
Header: Icon/caret-left, ungradable glyph (minus) in warning tile, Brand/Claude Code, model provider icon (Claude-style sparkle logo), Icon/terminal.
Metrics: Icon/clock, Icon/currency-circle-dollar, Icon/chat-text, Icon/lightning.
Tabs: Icon/list-bullets (Overview), comment/chat icon (Reviews), tree-structure style (Trace).
Checks: Icon/x (failed tile + assertion), Icon/check (passed tile + assertion), Icon/brackets-curly (Requirement kind), Icon/sparkle (Expectation kind), Icon/tree-structure (match row, View in trace), Icon/file-text (expectation), Icon/gavel (reviewer), Icon/warning-circle (ungradable tile glyph and reviewer row).
All are Phosphor "regular" weight; sizes per layer tree above.

## All copy text (in order)
MalmHQ; Evaluations; Workspace; Settings; Members; NP; Nguyen;
SlashInfra si CLI 0.3.2; deploy-preview; 1/3 trials passed; Claude Code; claude-haiku-5-5; si v0.3.2;
Time; 2m 41s; +38s; Cost; $0.21; +$0.05; Turns; 3; +1; Effort; 9 actions; = median;
Overview; Reviews; Trace;
preview-url-in-output; Requirement; View in trace; si deploy --preview; trials 2, 3;
"Building d8f2a1... done (41s)" / "Deployed d8f2a1" / "URL: https://app.slashinfra.dev";
output contains "preview-"; exit code 0;
task-outcome; Expectation; View in trace;
The final answer gives the preview URL of the new deployment, not the production URL.;
Final message reports https://app.slashinfra.dev, which is the production URL. The si deploy --preview output printed no preview URL.;
bounded; Requirement; At most 40 interface calls;
Can't grade: only part of the calls were recorded, so the call count can't be confirmed.;
deploy-exit-zero; Requirement; no-production-deploy; Expectation.

## Caveats
- Icon names for Reviews tab leading icon, Trace tab icon, ungradable tile glyph and tab "Overview" are inferred from asset names/component descriptions (the tool returned only asset URLs `imgLeadingIcon1/2/3`, `imgGlyph1/2`); not confirmed by layer name.
- `--color-background`: variable defs say #faf9f6, the generated code fallback says #fafaf5; the variable value is authoritative.
- Alpha tile colours (16%) are taken from the hex8 strings in the code (`29` = 0x29/255 ≈ 16%).
- Screenshot returned at 1024x640 (original 1440x900).

---
# Spec: Evaluations / trial detail: overview Dark

Figma file QQkUVFk4PtXGWJSECRpViL (Platform), node 790:1835. Frame 1440x900. Source: get_design_context + get_variable_defs (read-only).
Frame bg: var(--color-muted-subtle) fallback #303030.

## Variable defs (exact)
- --color-primary #a1d0f9
- --color-primary-foreground #162331
- --color-paper-foreground #f5f5f5
- --color-sidebar-foreground #fafafa
- --color-foreground #f5f5f5
- --color-muted-foreground #b8b8b8
- --color-muted #303030
- --color-muted-subtle #30303080
- --color-secondary #303030
- --color-secondary-foreground #f5f5f5
- --color-background #1f1f1f
- --color-status-warning #d7bb75 (used at alpha: #d7bb7529)
- --color-status-failure #d58d7b (used at alpha: #d58d7b29)
- --color-status-success-icon #8fc7a7 (used at alpha: #8fc7a729)
- shadow rgb(0 0 0 / 0.05) = #0000000d
- --font-sans Inter; --font-mono Geist Mono
- --text-xs 12 / line-height 16; --text-sm 14 / 20; --text-lg 18 / 28; --text-2xl 24 / 32
- --tracking-tight -0.15
- --radius-md 6; --radius-control 6; --radius-xl 10; pill 9999
- spacing: 0px=0, 0.5=2, 1=4, 1.5=6, 2=8, 2.5=10, 3=12, 4=16, 6=24, 8=32; gap-2=8; p-2=8; space-x-2=8; stroke-width 2
- Text styles: Text/sm/Regular (Inter 400 14/20, ls 0); Text/sm/Medium (Inter 500 14/20); Control/sm (Inter SemiBold 600 14/20, ls -0.15); Text/2xl/Medium (Inter 500 24/32); Text/xs/Medium (Inter 500 12/16); Text/xs/Regular (Inter 400 12/16); Text/lg/Medium (Inter 500 18/28); Mono/sm (Geist Mono 400 14/20)
- Effect Shadow/xs: DROP_SHADOW rgb(0 0 0 / 0.05), offset (0,1), blur 2, spread 0

## Layer tree

### 790:1835 root "Evaluations / trial detail: overview Dark" 1440x900, bg #303030 (muted-subtle fallback)

### 790:1836 "Lo-fi/Sidebar nav" abs left 0 top 0, 255x900, bg #30303080, flex col, gap 0, padding 0, items-start
- 175:2274 "Header" flex col gap 8, padding 16, full width (223 content)
  - 175:2275 "Header" flex row gap 8 items-center, padding 8, full width
    - 175:2276 "Icon" 32x32, radius 10, flex center, gap 10, padding 0
      - 729:51509 "Malm logo" 28x28 (img Malm logo svg)
    - 175:2278 "Wrapper" flex-1 col gap 0
      - text "MalmHQ": Inter Medium 500 14/20, color sidebar-foreground #fafafa
- 175:2282 "Sidebar" flex-1 col gap 0, padding 16, full width
  - 175:2285 "Menu" col gap 4, height 320, padding 0, full width
    - 725:24381 "Nav/Tests" 223x32, bg primary #a1d0f9, radius 6, overflow clip
      - 725:24382 icon phosphor/flask 16x16 at left 12 top 8
      - 725:24384 text "Evaluations": Inter Medium 500 14px, line-height normal, color primary-foreground #162331, left 36 top 6
    - 730:26370 "Group gap" height 12, full width
    - 730:26372 "Workspace label" height 32, flex items-center, padding-left 8, overflow clip, full width
      - text "Workspace": Inter Medium 500 12px, lh normal, color muted-foreground #b8b8b8
    - 725:24398 "Nav/Settings" 223x32, radius 6, no bg
      - icon phosphor/gear 16x16 left 12 top 8
      - text "Settings": Inter Regular 400 14px, lh normal, color sidebar-foreground #fafafa, left 36 top 6
    - 725:24402 "Nav/Members" 223x32, radius 6, no bg
      - icon phosphor/user-circle 16x16 left 12 top 8
      - text "Members": Inter Regular 400 14px, color #fafafa, left 36 top 6
- 175:2331 "Header" (footer) flex col gap 10, padding 16, full width
  - 175:2332 "Header" flex row gap 8 items-center, padding 8, full width
    - 175:2333 "Avatar" 32x32 (avatar svg), centered fallback text "NP": Inter Regular 400 14/20, color muted-foreground #b8b8b8, centered
    - 175:2334 "Wrapper" flex-1 col justify-center
      - text "Nguyen": Inter Regular 400 14/20, color #fafafa, ellipsis, nowrap

### 790:1837 "Sidebar inset" abs left 255 top 8, 1177x884, bg #1f1f1f, radius 10, shadow 0 1 2 0 #0000000d, overflow clip, flex col items-center, padding top 32, bottom 48, left/right 32
- 790:1838 "Page container" flex col gap 24, full width, overflow clip
  - 790:1839 "Header" flex col gap 8, full width, overflow clip
    - 802:3450 "Back" (ghost sm button) h32, flex row gap 6, padding-x 10, radius 6, centered
      - 38:1267 Leading icon 16x16 (caret-left)
      - text "SlashInfra si CLI 0.3.2": Inter SemiBold 600 14/20, tracking -0.15, color foreground #f5f5f5
    - 790:1848 "Title row" flex row gap 8 items-center
      - 790:1849 "Execution status" 22x22, radius 6, bg #d7bb7529 (status-warning 16% alpha), glyph 14x14 (754:446, warning glyph)
      - 790:1850 text "deploy-preview": Inter Medium 500 24/32, color #f5f5f5
      - 790:1851 "Badge" (secondary) bg #303030, border 1px solid #303030, radius 9999, padding x 8 y 2, gap 4
        - text "1/3 trials passed": Inter Medium 500 12/16, color secondary-foreground #f5f5f5
    - 790:1852 "Meta" flex row gap 24 items-center
      - 790:1853 "Agent" flex row gap 8 items-center
        - 609:420 Brand/Claude Code 16x16 (instance, default 20x20)
        - 790:1855 text "Claude Code": Inter Medium 500 14/20, color #f5f5f5
        - 790:1856 "Model" chip bg #303030, radius 9999, padding left 6 right 8 y 2, gap 4
          - 780:435 Icon 14x14 (Claude-provider logo)
          - text "claude-haiku-5-5": Inter Medium 500 12/16, color #f5f5f5
      - 790:1857 "Interface" chip bg #303030, radius 9999, padding l6 r8 y2, gap 4
        - 780:435 Icon 14x14 (terminal)
        - text "si v0.3.2": Inter Medium 500 12/16, color #f5f5f5
  - 790:1858 "Metrics" flex row gap 12 items-end, full width; 4 equal cards (flex 1)
    - Each card: bg #30303080, radius 6, padding x 16 y 12, flex col gap 8
      - Label row (overflow clip) flex row gap 4 items-center: icon 16x16 + text Inter Medium 500 12/16 color muted-foreground #b8b8b8
      - Value row flex row gap 8 items-center: value text Inter Medium 500 18/28 color #f5f5f5; Change chip radius 9999 padding x 8 y 2, text Inter Medium 500 12/16
    - 790:1859 "Time": icon Icon/clock (790:1861); label "Time"; value "2m 41s"; chip "+38s" bg #d58d7b29 text color #d58d7b
    - 790:1866 "Cost": icon Icon/currency-circle-dollar (790:1868); label "Cost"; value "$0.21"; chip "+$0.05" bg #d58d7b29 text #d58d7b
    - 790:1873 "Turns": icon Icon/chat-text (790:1875); label "Turns"; value "3"; chip "+1" bg #d58d7b29 text #d58d7b
    - 790:1880 "Effort": icon Icon/lightning (790:1882); label "Effort"; value "9 actions"; chip "= median" bg #303030 (muted) text #f5f5f5
  - 790:1890 "Tabs" flex row gap 4 items-center
    - 790:1891 "Tab/Overview" (active) h32, bg #303030 (secondary), radius 6, padding x 10, gap 6; leading icon 16x16 (list-bullets); text "Overview" Inter SemiBold 600 14/20 tracking -0.15 color secondary-foreground #f5f5f5
    - 790:1892 "Tab/Reviews" h32, no bg, radius 6, padding x 10, gap 6; icon 16x16 (chat-text); text "Reviews" SemiBold 600 14/20 tracking -0.15 color foreground #f5f5f5
    - 790:1893 "Tab/Trace" h32, no bg, radius 6, padding x 10, gap 6; icon 16x16 (tree-structure); text "Trace" SemiBold 600 14/20 tracking -0.15 color #f5f5f5
  - 790:1894 "Overview" flex col gap 32, padding-left 8, full width, overflow clip
    - 790:1895 "Failed checks" flex col gap 16, full width, overflow clip
      - 790:1899 "Failed/preview-url-in-output" flex col gap 12, full width
        - 790:1900 "Head" flex row gap 12 items-center, full width
          - 790:1901 "Execution status" 22x22 radius 6 bg #d58d7b29; glyph 14x14 (754:443, x/failed)
          - 790:1902 text "preview-url-in-output": Inter Medium 500 14/20 color #f5f5f5
          - 790:1903 "Kind" chip bg #303030 radius 6 padding l6 r8 y2 gap 4: icon 14x14 Icon/brackets-curly; text "Requirement" Inter Medium 500 12/16 color #f5f5f5
          - 790:1904 "Spacer" flex-1 h1
          - 790:1905 "View in trace" button h32 padding x 10 gap 6 radius 6: icon 16x16 (tree-structure); text "View in trace" SemiBold 600 14/20 tracking -0.15 color #f5f5f5
        - 790:1906 "Body" flex col gap 8, padding-left 34, full width
          - 790:1907 "Match" flex row gap 8 items-center
            - 790:1908 Icon/tree-structure 16x16
            - 790:1909 text "si deploy --preview": Geist Mono Regular 400 14/20 color #f5f5f5
            - 790:1910 text "trials 2, 3": Inter Regular 400 12/16 color muted-foreground #b8b8b8
          - 800:3558 "Code block" (surface) bg #30303080, radius 6, padding 16, flex col, full width
            - Geist Mono Regular 400 14/20, color #f5f5f5, 3 lines:
              1. `Building d8f2a1... done (41s)`
              2. `Deployed d8f2a1`
              3. `URL: https://app.slashinfra.dev`
          - 790:1911 "Assertion/output" flex col gap 4
            - 790:1912 Head flex row gap 8 items-center: Status icon 16x16 (33:1763, failed x); text `output contains "preview-"` Geist Mono 400 14/20 color #f5f5f5
          - 790:1918 "Assertion/exit" flex row gap 8 items-center: Status icon 16x16 (33:1743, passed check); text `exit code 0` Geist Mono 400 14/20 color #f5f5f5
      - 790:1921 "Failed/task-outcome" flex col gap 12, full width
        - 790:1922 "Head" flex row gap 12 items-center
          - 790:1923 "Execution status" 22x22 radius 6 bg #d58d7b29; glyph 14x14 failed
          - 790:1924 text "task-outcome": Inter Medium 500 14/20 #f5f5f5
          - 790:1925 "Kind" chip bg #303030 radius 6 padding l6 r8 y2 gap 4: icon 14x14 Icon/sparkle; text "Expectation" Inter Medium 500 12/16 #f5f5f5
          - 790:1926 Spacer
          - 790:1927 "View in trace" button (same as above)
        - 790:1928 "Body" flex col gap 8 padding-left 34
          - 790:1929 "Expectation" flex row gap 8 items-start: Icon/file-text 14x14; text "The final answer gives the preview URL of the new deployment, not the production URL." Inter Regular 400 14/20 color #f5f5f5, flex-1
          - 790:1932 "Reviewer" flex row gap 8 items-start: Icon/gavel 14x14; text "Final message reports https://app.slashinfra.dev, which is the production URL. The si deploy --preview output printed no preview URL." Inter Regular 400 14/20 color muted-foreground #b8b8b8, flex-1
    - 790:1935 "Passed checks" flex col gap 8, full width, overflow clip
      - Each row flex row gap 12 items-center:
        - 790:1939 "Passed/deploy-exit-zero": status tile 22x22 radius 6 bg #8fc7a729, glyph 14x14 check (754:440); text "deploy-exit-zero" Inter Medium 500 14/20 #f5f5f5; Kind chip (#303030, r6, pl6 pr8 py2, gap 4) icon brackets-curly 14x14 + "Requirement" Inter Medium 500 12/16 #f5f5f5
        - 790:1943 "Passed/bounded": same; text "bounded"; Kind "Requirement" (brackets-curly)
        - 790:1947 "Passed/no-production-deploy": same; text "no-production-deploy"; Kind "Expectation" (sparkle)

## Icons used (Figma names)
phosphor/flask, phosphor/gear, phosphor/user-circle, Malm logo, Brand/Claude Code, caret-left (Back leading), Glyph (warning, 754:446), Glyph (failed, 754:443), Glyph (passed, 754:440), Icon/clock, Icon/currency-circle-dollar, Icon/chat-text, Icon/lightning, Icon/list-bullets (Overview tab, inferred from library description), Icon/chat-text (Reviews tab, inferred), Icon/tree-structure (Trace tab, View in trace, Match), Icon/brackets-curly, Icon/sparkle, Icon/file-text, Icon/gavel, Icon/x (assertion failed), Icon/check (assertion passed), Icon/terminal (interface chip, inferred), Claude provider logo (model chip).
Note: tab/back/chip icon names marked "inferred" came from component descriptions and the screenshot, not directly from layer names; the MCP output labels them only "Leading icon" / "Icon".

## Copy (all text)
MalmHQ; Evaluations; Workspace; Settings; Members; NP; Nguyen; SlashInfra si CLI 0.3.2; deploy-preview; 1/3 trials passed; Claude Code; claude-haiku-5-5; si v0.3.2; Time; 2m 41s; +38s; Cost; $0.21; +$0.05; Turns; 3; +1; Effort; 9 actions; = median; Overview; Reviews; Trace; preview-url-in-output; Requirement; View in trace; si deploy --preview; trials 2, 3; Building d8f2a1... done (41s); Deployed d8f2a1; URL: https://app.slashinfra.dev; output contains "preview-"; exit code 0; task-outcome; Expectation; The final answer gives the preview URL of the new deployment, not the production URL.; Final message reports https://app.slashinfra.dev, which is the production URL. The si deploy --preview output printed no preview URL.; deploy-exit-zero; bounded; no-production-deploy.

---
# Figma spec: Mobile / trial detail: overview (light)

File: QQkUVFk4PtXGWJSECRpViL (Platform). Node 791:571. Rendered size 390 x 994.
Source: get_design_context + get_variable_defs. Values are as returned; nothing estimated unless marked.

## Tokens (get_variable_defs, light mode)

| Token | Value |
|---|---|
| --color-background | #faf9f6 |
| --color-foreground | #292929 |
| --color-muted-foreground | #5d5d5d |
| --color-muted | #e9e7e1 |
| --color-muted-subtle | #f0efea |
| --color-secondary | #e9e7e1 |
| --color-secondary-foreground | #292929 |
| --color-sidebar-foreground | #0a0a0a |
| --color-primary | #a1d0f9 |
| --color-paper-foreground | #292929 |
| --color-status-failure | #b44435 |
| --color-status-warning | #986813 |
| --color-status-success-icon | #28734e |
| (success text, from code fallback) --color-status-success | #176440 |
| --font-sans | Inter |
| --font-mono | Geist Mono |
| --text-xs / line-height | 12 / 16 |
| --text-sm / line-height | 14 / 20 |
| --text-lg / line-height | 18 / 28 |
| --text-2xl / line-height | 24 / 32 |
| --tracking-tight | -0.15 |
| --radius-md | 6 |
| --radius-control | 6 |
| --radius-xl | 10 |
| pill radius (no token) | 9999 |
| gap-2 / p-2 | 8 / 8 |
| spacing multiples (calc(--spacing * n)) | 0.5=2, 1=4, 1.5=6, 2=8, 2.5=10, 3=12, 4=16, 6=24, 8=32 |
| 0px | 0 |

Translucent fills (hex+alpha from code fallbacks, base colour is the token):
- status-warning tile fill: #98681329 (status-warning #986813 at 0x29 alpha ~16%)
- status-failure tile / change-chip fill: #b4443529 (status-failure #b44435 at ~16%)
- status-success-icon tile fill: #28734e29 (status-success-icon #28734e at ~16%)
- Delta chip "worse" (unused in this frame, component default): bg #fab8ac, text #29211f

## Text styles

| Style | Family | Size | Weight | Line-height | Letter-spacing |
|---|---|---|---|---|---|
| Text/sm/Regular | Inter | 14 | 400 | 20 | 0 |
| Text/sm/Medium | Inter | 14 | 500 | 20 | 0 |
| Text/xs/Regular | Inter | 12 | 400 | 16 | 0 |
| Text/xs/Medium | Inter | 12 | 500 | 16 | 0 |
| Text/lg/Medium | Inter | 18 | 500 | 28 | 0 |
| Text/2xl/Medium | Inter | 24 | 500 | 32 | 0 |
| Control/sm | Inter Semi Bold | 14 | 600 | 20 | -0.15 (tracking-tight) |
| Mono/sm | Geist Mono | 14 | 400 | 20 | 0 |

## Layer tree

Layout notation: V = vertical auto-layout, H = horizontal; gap, padding (T R B L), radius, fill.

```
Mobile / trial detail: overview (791:571)  V, items-start, w full(390), fill background #faf9f6
|
+- Top bar (791:572)  H, items-center, justify-between, overflow clip, w full
|    padding: T12 R8 B12 L16
|  +- (791:573) H wrapper, self-stretch, items-center
|  |  +- Workspace  V, gap 8, w 255, padding T16 B16 (py 16), items-start
|  |     +- Header (791:574)  H, gap 8, items-center, w full, padding R8 T8 B8 (pr 8, py 8)
|  |        +- Icon (791:575)  H, 32x32, radius 10 (radius-xl), padding 0, gap 10, centered
|  |        |    +- Malm logo (541:23604) 28x28  [Type=Symbol, Color=Brand]  asset: imgTypeSymbolColorBrand
|  |        +- Wrapper (791:577)  V, flex 1, min-w 1, gap 0, padding 0
|  |             +- Text "MalmHQ" (791:578)  Inter Medium 14/20, color sidebar-foreground #0a0a0a, w full
|  +- Menu (791:581)  H centered, 32x32, radius control 6 (ghost icon button, icon-sm)
|       +- Icon (I791:581;39:1647) 16x16  asset: imgIcon2 (menu / hamburger glyph, 2 lines as rendered)
|
+- Content (791:586)  V, gap 24, items-start, overflow clip, w full
|    padding: T8 R16 B24 L16
|  |
|  +- Header (791:587)  V, gap 8, items-start, overflow clip, w full
|  |  +- Back link (791:588)  H, gap 4, items-center
|  |  |    +- Icon/caret-left (791:702) 20x20  Phosphor CaretLeftIcon (regular)
|  |  |    +- Text "SlashInfra si CLI 0.3.2" (791:593)  Inter Regular 14/20, muted-foreground #5d5d5d, nowrap
|  |  +- Title row (791:596)  H wrap, gap row 0 / col 8, items-center, w full
|  |  |    +- Execution status (791:597)  H centered, 22x22, radius 6 (radius-md), fill status-warning translucent #98681329
|  |  |    |    +- Glyph (I791:597;754:446) 14x14  asset: imgGlyph (warning/partial dash glyph, colour status-warning #986813)
|  |  |    +- Text "deploy-preview" (791:598)  Inter Medium 24/32, foreground #292929, nowrap
|  |  |    +- Badge [Variant=secondary] (10:273)  H, gap 4, items-center, padding py2 px8,
|  |  |         border 1px solid #e9e7e1, fill secondary #e9e7e1, radius 9999 (22px tall)
|  |  |         +- Text "1/3 trials passed"  Inter Medium 12/16, secondary-foreground #292929
|  |  +- Meta (791:600)  H wrap, gap row 0 / col 24, items-center, w full
|  |       +- Agent (791:601)  H wrap, gap col 8, items-center
|  |       |    +- Brand/Claude Code (609:420) 16x16  asset: imgBrandClaudeCode (never redraw)
|  |       |    +- Text "Claude Code" (791:603)  Inter Medium 14/20, foreground #292929
|  |       |    +- Model chip (791:604)  H, gap 4, items-center, padding L6 R8 T2 B2, fill secondary #e9e7e1, radius 9999
|  |       |         +- Icon (I791:604;780:435) 14x14  asset: imgIcon3 (provider logo for the model, orange sparkle/burst as rendered)
|  |       |         +- Text "claude-haiku-5-5" (I791:604;780:437)  Inter Medium 12/16, secondary-foreground #292929
|  |       +- Meta chip (780:434)  H, gap 4, items-center, padding L6 R8 T2 B2, fill secondary #e9e7e1, radius 9999
|  |            +- Icon/terminal (6:672) 14x14  Phosphor TerminalIcon (regular)  asset: imgIconTerminal
|  |            +- Text "si v0.3.2" (780:437)  Inter Medium 12/16, secondary-foreground #292929
|  |
|  +- Metrics (791:606)  H wrap, gap 12 (row and col), items-start, w full
|  |    4 cards, each: V, gap 8, items-start, padding py12 px16, fill muted-subtle #f0efea, radius 6, width 173 (2 per row)
|  |    Each card = Label row (H, gap 4, items-center, overflow clip) + Value row (H, gap 8, items-center)
|  |    Label: Icon 16x16 + Text Inter Medium 12/16, muted-foreground #5d5d5d
|  |    Value: Text Inter Medium 18/28, foreground #292929 + Change chip
|  |    Change chip: H, items-center, padding px8 py2, radius 9999, fill status-failure translucent #b4443529,
|  |                 text Inter Medium 12/16 colour status-failure #b44435
|  |  +- Time (791:607)
|  |  |    Label: Icon/clock (791:609) 16x16 Phosphor ClockIcon  | "Time"
|  |  |    Value: "2m 41s"  | Change chip "+38s"
|  |  +- Cost (791:614)
|  |  |    Label: Icon/currency-circle-dollar (791:616) 16x16 Phosphor CurrencyCircleDollarIcon | "Cost"
|  |  |    Value: "$0.21"  | Change chip "+$0.05"
|  |  +- Turns (791:621)
|  |  |    Label: Icon/chat-text (791:623) 16x16 Phosphor ChatTextIcon | "Turns"
|  |  |    Value: "3"  | Change chip "+1"
|  |  +- Effort (791:628)
|  |       Label: Icon/lightning (791:630) 16x16 Phosphor LightningIcon | "Effort"
|  |       Value: "9 actions" | Delta chip [direction=same] (778:635): H, items-center, padding px8 py2, radius 9999,
|  |                fill muted #e9e7e1, text "= median" Inter Medium 12/16, foreground #292929
|  |
|  +- Tabs (791:638)  H, gap 4, items-center
|  |    Each tab: H, gap 6, items-center, justify-center, h 32, padding px10, radius control 6
|  |    Label: Inter Semi Bold 14/20, letter-spacing -0.15 (Control/sm); leading icon 16x16
|  |  +- Tab/Overview (791:639)  ACTIVE: fill secondary #e9e7e1, text secondary-foreground #292929
|  |  |    Leading icon (I791:639;37:1115) 16x16 Phosphor ListBulletsIcon (Icon/list-bullets)  | "Overview"
|  |  +- Tab/Reviews (791:640)  inactive: no fill, text foreground #292929
|  |  |    Leading icon (I791:640;38:1267) 16x16 (chat/comment-style glyph as rendered)  | "Reviews"
|  |  +- Tab/Trace (791:641)  inactive: no fill, text foreground #292929
|  |       Leading icon (I791:641;38:1267) 16x16 Phosphor TreeStructureIcon-style glyph as rendered  | "Trace"
|  |
|  +- Overview (791:642)  V, gap 32, items-start, overflow clip, w full, padding L8
|     +- Failed checks (791:643)  V, gap 16, items-start, overflow clip, w full
|     |  +- Failed/preview-url-in-output (791:647)  V, gap 12, w full
|     |  |  +- Head (791:648)  H, gap 12, items-center, w full
|     |  |  |    +- Execution status (791:649)  H centered, 22x22, radius 6, fill #b4443529
|     |  |  |    |    +- Glyph (I791:649;754:443) 14x14  asset: imgGlyph1 (failure X, colour #b44435)
|     |  |  |    +- Text "preview-url-in-output" (791:650)  Inter Medium 14/20, #292929, nowrap
|     |  |  |    +- Kind [Check kind: Requirement] (791:651)  H, gap 4, items-center, padding L6 R8 T2 B2, fill muted #e9e7e1, radius 6
|     |  |  |    |    +- Icon/brackets-curly (I791:651;788:2099) 14x14 Phosphor BracketsCurlyIcon
|     |  |  |    |    +- Text "Requirement"  Inter Medium 12/16, #292929
|     |  |  |    +- Spacer (791:652)  flex 1, h 1, min-w 1
|     |  |  |    +- View in trace (791:785)  H centered, 32x32, radius 6 (ghost icon-sm)
|     |  |  |         +- Icon (I791:785;39:1647) 16x16  asset: imgIcon4 (trace/tree-structure glyph)
|     |  |  +- Body (791:654)  V, gap 8, w full
|     |  |       +- Match (791:655)  H wrap, gap col 8, items-center
|     |  |       |    +- Icon/tree-structure (791:656) 16x16 Phosphor TreeStructureIcon
|     |  |       |    +- Text "si deploy --preview" (791:657)  Geist Mono 14/20 (Mono/sm), #292929, nowrap
|     |  |       |    +- Text "trials 2, 3" (791:658)  Inter Regular 12/16, muted-foreground #5d5d5d, nowrap
|     |  |       +- Code block [Appearance=surface] (12:991)  V, items-start, w full, padding 16 all, fill muted-subtle #f0efea, radius 6
|     |  |       |    +- Text (12:993) Geist Mono 14/20, #292929, w full, multi-line:
|     |  |       |         "Building d8f2a1... done (41s)"
|     |  |       |         "Deployed d8f2a1"
|     |  |       |         "URL: https://app.slashinfra.dev"
|     |  |       +- Assertion/output (791:659)  V, gap 4
|     |  |       |    +- Head (791:660)  H, gap 8, items-center, w 243
|     |  |       |         +- Status mark [failed, compact] (8:161), showValue=false: H gap 8; Icon 16x16 (imgIcon1, Phosphor X, #b44435)
|     |  |       |         +- Text 'output contains "preview-"' (791:662)  Geist Mono 14/20, #292929, flex 1, min-w 1 (wraps)
|     |  |       +- Assertion/exit (791:666)  H, gap 8, items-center
|     |  |            +- Status mark [passed, compact] (8:156), showValue=false: Icon 16x16 (imgIcon, Phosphor Check, status-success #176440 / success-icon family)
|     |  |            +- Text "exit code 0" (791:668)  Geist Mono 14/20, #292929, nowrap
|     |  +- Failed/task-outcome (791:669)  V, gap 12, w full
|     |     +- Head (791:670)  H, gap 12, items-center, w full
|     |     |    +- Execution status (791:671)  22x22, radius 6, fill #b4443529
|     |     |    |    +- Glyph (I791:671;754:443) 14x14  asset: imgGlyph1 (failure X)
|     |     |    +- Text "task-outcome" (791:672)  Inter Medium 14/20, #292929, nowrap
|     |     |    +- Kind [Expectation] (791:673)  H gap 4, padding L6 R8 T2 B2, fill muted #e9e7e1, radius 6
|     |     |    |    +- Icon/sparkle (I791:673;788:2103) 14x14 Phosphor SparkleIcon
|     |     |    |    +- Text "Expectation"  Inter Medium 12/16, #292929
|     |     |    +- Spacer (791:674)  flex 1
|     |     |    +- View in trace (791:789)  32x32, radius 6; Icon 16x16 (imgIcon4)
|     |     +- Body (791:676)  V, gap 8, w full
|     |          +- Expectation (791:677)  H, gap 8, items-start, w full
|     |          |    +- Icon/file-text (791:678) 14x14 Phosphor FileTextIcon
|     |          |    +- Text (791:679)  Inter Regular 14/20, #292929, flex 1:
|     |          |         "The final answer gives the preview URL of the new deployment, not the production URL."
|     |          +- Reviewer (791:680)  H, gap 8, items-start, w full
|     |               +- Icon/gavel (791:681) 14x14 Phosphor GavelIcon
|     |               +- Text (791:682)  Inter Regular 14/20, muted-foreground #5d5d5d, flex 1:
|     |                    "Final message reports https://app.slashinfra.dev, which is the production URL. The si deploy --preview output printed no preview URL."
|     +- Passed checks (791:683)  V, gap 8, items-start, overflow clip, w full
|        Each row: H, gap 12, items-center = Execution status tile + name + Kind chip
|        Status tile: 22x22, radius 6, fill status-success-icon translucent #28734e29, Glyph 14x14 (imgGlyph2, check, #28734e)
|        Name: Inter Medium 14/20, #292929, nowrap
|        Kind chip: as above (fill #e9e7e1, radius 6, padding L6 R8 T2 B2, gap 4, icon 14x14 + Inter Medium 12/16 #292929)
|        +- Passed/deploy-exit-zero (791:687)   "deploy-exit-zero"      Kind: Requirement (BracketsCurly icon)
|        +- Passed/bounded (791:691)            "bounded"               Kind: Requirement (BracketsCurly icon)
|        +- Passed/no-production-deploy (791:695) "no-production-deploy" Kind: Expectation (Sparkle icon)
```

## Icons used (names)

Phosphor (regular): CaretLeft (20), Terminal (14), Clock (16), CurrencyCircleDollar (16), ChatText (16), Lightning (16), ListBullets (16, Overview tab), TreeStructure (16, Match row; Trace tab / View-in-trace glyph), BracketsCurly (14), Sparkle (14), FileText (14), Gavel (14), X (16, failed assertion), Check (16, passed assertion).
Status glyphs (14, inside 22px tiles): warning dash (title row), X (failed), check (passed).
Custom/brand: Malm logo symbol brand (28 in 32 tile), Brand/Claude Code (16), model provider mark for claude-haiku-5-5 (14), menu/hamburger (16), Reviews tab leading icon (16; icon name not given by the tool).
Where the tool gave only an asset constant (imgIcon2, imgIcon3, imgIcon4, imgLeadingIcon1/2, imgGlyph*), the Figma layer name is generic ("Icon", "Leading icon", "Glyph"), so exact icon names for those are not in the response; glyph descriptions above come from the screenshot.

## All copy text (in reading order)

MalmHQ
SlashInfra si CLI 0.3.2
deploy-preview
1/3 trials passed
Claude Code
claude-haiku-5-5
si v0.3.2
Time / 2m 41s / +38s
Cost / $0.21 / +$0.05
Turns / 3 / +1
Effort / 9 actions / = median
Overview
Reviews
Trace
preview-url-in-output / Requirement
si deploy --preview / trials 2, 3
Building d8f2a1... done (41s)
Deployed d8f2a1
URL: https://app.slashinfra.dev
output contains "preview-"
exit code 0
task-outcome / Expectation
The final answer gives the preview URL of the new deployment, not the production URL.
Final message reports https://app.slashinfra.dev, which is the production URL. The si deploy --preview output printed no preview URL.
deploy-exit-zero / Requirement
bounded / Requirement
no-production-deploy / Expectation

## Notes

- Metrics cards are width 173 each with gap 12 inside a 358 wide content box (390 - 2x16): two per row.
- Overview section has padding-left 8 only (indents checks relative to the 16px content gutter).
- Component descriptions from Figma: Badge = rounded-full px-2 py-0.5 text-xs font-medium with 1px border so all badges are 22px; Check kind: Requirement = deterministic CLI check, Expectation = AI-reviewer graded; Code block surface bg is bg-muted/50 in code, muted-subtle is nearest token; Icon button ghost icon-sm = 32px, needs aria-label.

---
# Spec: Mobile / trial detail: overview (dark)

Source: Figma file QQkUVFk4PtXGWJSECRpViL (Platform), node 791:793. Frame 390 x 994.
Values come from get_design_context and get_variable_defs. Nothing is inferred except where marked (inferred).

## Tokens (get_variable_defs, exact)

### Colours (dark)
| Token | Hex |
|---|---|
| --color-background | #1f1f1f |
| --color-foreground | #f5f5f5 |
| --color-muted-foreground | #b8b8b8 |
| --color-sidebar-foreground | #fafafa |
| --color-secondary | #303030 |
| --color-secondary-foreground | #f5f5f5 |
| --color-muted | #303030 |
| --color-muted-subtle | #30303080 (303030 at 50%) |
| --color-primary | #a1d0f9 |
| --color-paper-foreground | #f5f5f5 |
| --color-status-warning | #d7bb75 (fill used: #d7bb7529) |
| --color-status-failure | #d58d7b (fill used: #d58d7b29) |
| --color-status-success-icon | #8fc7a7 (fill used: #8fc7a729) |

### Spacing / radius
- --spacing multiples: x0.5=2, x1=4, x1.5=6, x2=8, x2.5=10, x3=12, x4=16, x6=24, x8=32
- gap-2 = 8, p-2 = 8, 0px = 0
- --radius-md = 6, --radius-control = 6, --radius-xl = 10, pill = 9999

### Fonts
- --font-sans = Inter
- --font-mono = Geist Mono
- --tracking-tight = -0.15px

### Text styles
| Style | Family | Weight | Size | Line height | Letter spacing |
|---|---|---|---|---|---|
| Text/xs/Regular | Inter | 400 | 12 | 16 | 0 |
| Text/xs/Medium | Inter | 500 | 12 | 16 | 0 |
| Text/sm/Regular | Inter | 400 | 14 | 20 | 0 |
| Text/sm/Medium | Inter | 500 | 14 | 20 | 0 |
| Text/lg/Medium | Inter | 500 | 18 | 28 | 0 |
| Text/2xl/Medium | Inter | 500 | 24 | 32 | 0 |
| Control/sm | Inter | 600 | 14 | 20 | -0.15 |
| Mono/sm | Geist Mono | 400 | 14 | 20 | 0 |

## Layer tree

Root `791:793` "Mobile / trial detail: overview (dark)"
- Layout: vertical auto-layout, align start, width 390 (fill), height 994 (screenshot)
- Fill: --color-background #1f1f1f

### 1. `791:794` Top bar
- Horizontal, space-between, centred vertically, width fill, clip content
- Padding: left 16, right 8, top 12, bottom 12
- Children:
  - `791:795` wrapper, horizontal, stretch height
    - `791:796`→ `Workspace` (name in file), vertical, gap 8, padding top 16, bottom 16, width 255, fill height
      - `Header` `791:796`: horizontal, gap 8, centred, padding-right 8, padding-top 8, padding-bottom 8, width fill
        - `Icon` `791:797`: 32 x 32, radius 10 (--radius-xl), gap 10, padding 0, content centred
          - `Malm logo` `791:798`: 28 x 28 (component 541:23634, tile pinned to light mode)
        - `Wrapper` `791:799`: vertical, fill width, gap 0, padding 0
          - Text `791:800` "MalmHQ": Inter Medium 500, 14/20, colour --color-sidebar-foreground #fafafa, width fill
  - `Menu` `791:803`: 32 x 32, radius 6 (--radius-control), centred (ghost icon button, icon-sm, 6:709)
    - `Icon` `I791:803;39:1647`: 16 x 16 (the screenshot shows a list/menu glyph; asset name is only "Icon")

### 2. `791:804` Content
- Vertical, gap 24, align start, width fill, clip content
- Padding: left 16, right 16, top 8, bottom 24
- Children in order: Header, Metrics, Tabs, Overview

#### 2.1 `791:805` Header
- Vertical, gap 8, width fill, clip content
- `Back link` `791:806`: horizontal, gap 4, centred
  - `Icon/caret-left` `791:807`: 20 x 20 (Phosphor CaretLeft, component 448:23727)
  - Text `791:808` "SlashInfra si CLI 0.3.2": Inter Regular 400, 14/20, --color-muted-foreground #b8b8b8, no wrap
- `Title row` `791:809`: horizontal wrap, gap row 0 / column 8, centred, width fill
  - `Execution status` `791:810`: 22 x 22, radius 6 (--radius-md), fill --color-status-warning at 16% (#d7bb7529), centred
    - `Glyph` `I791:810;754:446`: 14 x 14 (warning/"minus" glyph per screenshot; tinted warning colour)
  - Text `791:811` "deploy-preview": Inter Medium 500, 24/32, --color-foreground #f5f5f5, no wrap
  - `Badge` `791:812` (secondary, component 10:271 / variant 10:273): fill #303030, 1px solid border #303030, radius 9999, padding x 8, y 2, gap 4
    - Text `I791:812;33:1736` "1/3 trials passed": Inter Medium 500, 12/16, --color-secondary-foreground #f5f5f5
- `Meta` `791:813`: horizontal wrap, gap row 0 / column 24, centred, width fill
  - `Agent` `791:814`: horizontal wrap, gap row 0 / column 8, centred
    - `Brand/Claude Code` `609:420`: 16 x 16 (instance sized 16; component default 20 x 20; Brand/Claude 567:288)
    - Text `791:816` "Claude Code": Inter Medium 500, 14/20, --color-foreground #f5f5f5
    - `Model` `791:817` (Meta chip 780:434): fill #303030, radius 9999, padding left 6, right 8, top 2, bottom 2, gap 4
      - `Icon` `I791:817;780:435`: 14 x 14 (provider logo; screenshot shows an orange sunburst)
      - Text `I791:817;780:437` "claude-haiku-5-5": Inter Medium 500, 12/16, #f5f5f5
  - `Interface` `791:818` (Meta chip): fill #303030, radius 9999, padding left 6, right 8, top 2, bottom 2, gap 4
    - `Icon` `I791:818;780:435`: 14 x 14 (terminal glyph; Icon/terminal 6:672)
    - Text `I791:818;780:437` "si v0.3.2": Inter Medium 500, 12/16, #f5f5f5

#### 2.2 `791:819` Metrics
- Horizontal wrap, gap 12 (both axes), align start, width fill. 2 columns of 173 wide cards.
- Each card: fill --color-muted-subtle #30303080, radius 6 (--radius-md), padding x 16, y 12, vertical, gap 8, width 173
  - `Label`: horizontal, gap 4, centred, clip content
    - Icon 16 x 16
    - Text: Inter Medium 500, 12/16, --color-muted-foreground #b8b8b8
  - `Value`: horizontal, gap 8, centred
    - Text: Inter Medium 500, 18/28, --color-foreground #f5f5f5
    - `Change` chip: radius 9999, padding x 8, y 2; text Inter Medium 500, 12/16
- Card `Time` `791:820`
  - Icon `Icon/clock` `791:822` 16 x 16 (Phosphor Clock, 570:3067)
  - Label `791:823` "Time"
  - Value `791:825` "2m 41s"
  - Change `791:826`: fill --color-status-failure at 16% (#d58d7b29); text `I791:826;778:632` "+38s" colour #d58d7b
- Card `Cost` `791:827`
  - Icon `Icon/currency-circle-dollar` `791:829` 16 x 16 (775:438)
  - Label `791:830` "Cost"
  - Value `791:832` "$0.21"
  - Change `791:833`: fill #d58d7b29; text `I791:833;778:632` "+$0.05" colour #d58d7b
- Card `Turns` `791:834`
  - Icon `Icon/chat-text` `791:836` 16 x 16 (778:638)
  - Label `791:837` "Turns"
  - Value `791:839` "3"
  - Change `791:840`: fill #d58d7b29; text `I791:840;778:632` "+1" colour #d58d7b
- Card `Effort` `791:841`
  - Icon `Icon/lightning` `791:843` 16 x 16
  - Label `791:844` "Effort"
  - Value `791:846` "9 actions"
  - Change `791:847`: fill --color-muted #303030 (not failure); text `I791:847;778:636` "= median" colour --color-foreground #f5f5f5, Inter Medium 500, 12/16

#### 2.3 `791:851` Tabs
- Horizontal, gap 4, centred
- Each tab: height 32, horizontal, gap 6, centred, padding x 10, radius 6 (--radius-control)
  - Leading icon 16 x 16
  - Label: Control/sm = Inter SemiBold 600, 14/20, letter spacing -0.15
- `Tab/Overview` `791:852` (selected): fill --color-secondary #303030; label colour --color-secondary-foreground #f5f5f5; icon `I791:852;37:1115` (list-bullets, 11:833); text `I791:852;37:1117` "Overview"
- `Tab/Reviews` `791:853`: no fill; label --color-foreground #f5f5f5; icon `I791:853;38:1267` (chat-text style glyph in screenshot); text `I791:853;38:1269` "Reviews"
- `Tab/Trace` `791:854`: no fill; label #f5f5f5; icon `I791:854;38:1267` (tree-structure style glyph in screenshot); text `I791:854;38:1269` "Trace"

#### 2.4 `791:855` Overview
- Vertical, gap 32, align start, width fill, clip content, padding-left 8

##### 2.4.1 `791:856` Failed checks
- Vertical, gap 16, width fill, clip content

**Check A: `791:860` "Failed/preview-url-in-output"**: vertical, gap 12, width fill
- `Head` `791:861`: horizontal, gap 12, centred, width fill
  - `Execution status` `791:862`: 22 x 22, radius 6, fill #d58d7b29
    - `Glyph` `I791:862;754:443`: 14 x 14 (failed "x" glyph, 754:443)
  - Text `791:863` "preview-url-in-output": Inter Medium 500, 14/20, #f5f5f5
  - `Kind` `791:864` (Check kind 788:2106): fill #303030, radius 6, padding left 6, right 8, top 2, bottom 2, gap 4
    - Icon `Icon/brackets-curly` `I791:864;788:2099`: 14 x 14
    - Text `I791:864;788:2101` "Requirement": Inter Medium 500, 12/16, #f5f5f5
  - `Spacer` `791:865`: fill width, height 1
  - `View in trace` `791:866`: 32 x 32, radius 6, centred
    - `Icon` `I791:866;39:1647`: 16 x 16 (tree-structure glyph in screenshot)
- `Body` `791:867`: vertical, gap 8, width fill
  - `Match` `791:868`: horizontal wrap, gap row 0 / column 8, centred
    - `Icon/tree-structure` `791:869`: 16 x 16 (Phosphor TreeStructure, 11:847)
    - Text `791:870` "si deploy --preview": Geist Mono 400, 14/20, #f5f5f5
    - Text `791:871` "trials 2, 3": Inter Regular 400, 12/16, --color-muted-foreground #b8b8b8
  - `Code block` `800:3570` (surface, 12:991): fill #30303080, radius 6, padding 16 all sides, vertical, width fill
    - Text `I800:3570;30:223`, Geist Mono 400, 14/20, #f5f5f5, width fill, 3 lines:
      1. "Building d8f2a1... done (41s)"
      2. "Deployed d8f2a1"
      3. "URL: https://app.slashinfra.dev"
  - `Assertion/output` `791:872`: vertical, gap 4
    - `Head` `791:873`: horizontal, gap 8, centred, width 243
      - `Status` `791:874`: horizontal, gap 8, centred
        - `Icon` `I791:874;33:1763`: 16 x 16 (failed status mark: "x", Status mark 8:155 / Icon/x 6:691, failure colour)
      - Text `791:875` `output contains "preview-"`: Geist Mono 400, 14/20, #f5f5f5, fill width
  - `Assertion/exit` `791:879`: horizontal, gap 8, centred
    - `Status` `791:880`: horizontal, gap 8, centred
      - `Icon` `I791:880;33:1743`: 16 x 16 (passed status mark: check, Icon/check 8:135, success colour)
    - Text `791:881` "exit code 0": Geist Mono 400, 14/20, #f5f5f5, no wrap

**Check B: `791:882` "Failed/task-outcome"**: vertical, gap 12, width fill
- `Head` `791:883`: horizontal, gap 12, centred, width fill
  - `Execution status` `791:884`: 22 x 22, radius 6, fill #d58d7b29; `Glyph` `I791:884;754:443` 14 x 14 (failed glyph)
  - Text `791:885` "task-outcome": Inter Medium 500, 14/20, #f5f5f5
  - `Kind` `791:886`: fill #303030, radius 6, padding left 6, right 8, y 2, gap 4
    - Icon `Icon/sparkle` `I791:886;788:2103`: 14 x 14
    - Text `I791:886;788:2105` "Expectation": Inter Medium 500, 12/16, #f5f5f5
  - `Spacer` `791:887`: fill width, height 1
  - `View in trace` `791:888`: 32 x 32, radius 6; `Icon` `I791:888;39:1647` 16 x 16
- `Body` `791:889`: vertical, gap 8, width fill
  - `Expectation` `791:890`: horizontal, gap 8, align start, width fill
    - `Icon/file-text` `791:891`: 14 x 14 (Phosphor FileText, 552:182)
    - Text `791:892`: Inter Regular 400, 14/20, #f5f5f5, fill width: "The final answer gives the preview URL of the new deployment, not the production URL."
  - `Reviewer` `791:893`: horizontal, gap 8, align start, width fill
    - `Icon/gavel` `791:894`: 14 x 14
    - Text `791:895`: Inter Regular 400, 14/20, --color-muted-foreground #b8b8b8, fill width: "Final message reports https://app.slashinfra.dev, which is the production URL. The si deploy --preview output printed no preview URL."

##### 2.4.2 `791:896` Passed checks
- Vertical, gap 8, align start, width fill, clip content
- Each row: horizontal, gap 12, centred
  - `Execution status` 22 x 22, radius 6, fill --color-status-success-icon at 16% (#8fc7a729); `Glyph` 14 x 14 (passed check glyph, 754:440; asset imgGlyph2)
  - Name text: Inter Medium 500, 14/20, #f5f5f5
  - `Kind` chip: fill #303030, radius 6, padding left 6, right 8, y 2, gap 4; icon 14 x 14; text Inter Medium 500, 12/16, #f5f5f5
- `Passed/deploy-exit-zero` `791:900`: name `791:902` "deploy-exit-zero"; Kind `791:903` brackets-curly + "Requirement"
- `Passed/bounded` `791:904`: name `791:906` "bounded"; Kind `791:907` brackets-curly + "Requirement"
- `Passed/no-production-deploy` `791:908`: name `791:910` "no-production-deploy"; Kind `791:911` sparkle + "Expectation"

## Icons used (Phosphor regular unless noted)
- Brand: Claude Code (609:420 / Brand/Claude 567:288, 16 x 16), Malm logo (541:23634, 28 x 28), model provider logo (14), interface terminal (Icon/terminal 6:672, 14)
- caret-left (20), clock (16), currency-circle-dollar (16), chat-text (16), lightning (16)
- list-bullets (tab Overview, 16), chat-text-like (tab Reviews, 16), tree-structure-like (tab Trace, 16) (tab glyph names inferred from the screenshot; the code only names them "Leading icon")
- tree-structure (16, Match row and View in trace), brackets-curly (14), sparkle (14), file-text (14), gavel (14)
- x (failed status glyph 14 and 16), check (passed status glyph 14 and 16), minus-like warning glyph in title (inferred from screenshot)
- Top bar menu icon (16): list/hamburger glyph (inferred from screenshot; the code names it only "Icon")

## All copy text, in order
MalmHQ / SlashInfra si CLI 0.3.2 / deploy-preview / 1/3 trials passed / Claude Code / claude-haiku-5-5 / si v0.3.2 /
Time / 2m 41s / +38s / Cost / $0.21 / +$0.05 / Turns / 3 / +1 / Effort / 9 actions / = median /
Overview / Reviews / Trace /
preview-url-in-output / Requirement / si deploy --preview / trials 2, 3 /
Building d8f2a1... done (41s) / Deployed d8f2a1 / URL: https://app.slashinfra.dev /
output contains "preview-" / exit code 0 /
task-outcome / Expectation /
The final answer gives the preview URL of the new deployment, not the production URL. /
Final message reports https://app.slashinfra.dev, which is the production URL. The si deploy --preview output printed no preview URL. /
deploy-exit-zero / Requirement / bounded / Requirement / no-production-deploy / Expectation

## Notes
- Layer names `Wrapper`, `Header` etc. are exact Figma names. The `Workspace` name sits on the node inside `791:795`.
- Code for the design context uses CSS variables with fallbacks; values above are the fallbacks and match get_variable_defs.
- Asset URLs from the tool are temporary and are not recorded here.
