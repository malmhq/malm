# Trial overview design check (fm-trial-overview)

Figma values: `figma-spec.md`. Images: `figma-<frame>.png`, `app-<state>-<desktop|mobile>-<light|dark>.png`, `diff-*.png`. App shots come from the real web stack with the API results patched in the browser to the Figma sample states (one trial with a failed requirement, a failed expectation, passes; pending and ungradable variants).

Left out as owner-approved (v2 data): Cost, Turns, Effort cards, delta chips, "View in trace", check evidence (match line, code block, assertions). They show as differences in every diff.
Still open until other PRs merge (rebase then): tab style (fm-evaluations-list PR 733), 22px tinted status tiles and glyphs (fm-executions-list PR 736), Claude crab and model-provider mark (PR 733), sidebar and mobile top bar (fm-mobile-menu). Trial switcher removed (owner decision).

| Frame | Figma | App | Diff | Status |
|---|---|---|---|---|
| Overview light 769:434 | ![](figma-overview-light.png) | ![](app-default-desktop-light.png) | ![](diff-default-desktop-light.png) | Header, back link, badge, chips, time card, check rows match except the items above |
| Scrolled light 789:871 | ![](figma-scrolled-light.png) | ![](app-scrolled-desktop-light.png) | ![](diff-scrolled-desktop-light.png) | Sticky bar (title and tabs) built; tabs/tile styles wait for PR 733/736 |
| Review pending 806:3609 | ![](figma-pending-light.png) | ![](app-pending-desktop-light.png) | ![](diff-pending-desktop-light.png) | "Review pending" badge, "Independent review running" / "Review queued"; clock/loader glyphs wait for PR 736 |
| Check ungradable 806:4064 | ![](figma-ungradable-light.png) | ![](app-ungradable-desktop-light.png) | ![](diff-ungradable-desktop-light.png) | Ungradable group with description and explanation lines; tile waits for PR 736 |
| Overview dark 790:1835 | ![](figma-overview-dark.png) | ![](app-default-desktop-dark.png) | ![](diff-default-desktop-dark.png) | Same as light |
| Mobile light 791:571 | ![](figma-mobile-light.png) | ![](app-default-mobile-light.png) | ![](diff-default-mobile-light.png) | Plain muted back link with 20px caret, 2-column time card |
| Mobile dark 791:793 | ![](figma-mobile-dark.png) | ![](app-default-mobile-dark.png) | ![](diff-default-mobile-dark.png) | Same as light |

Dark scrolled, pending and ungradable frames (790:2337, 807:5479, 807:5657): shots taken (`app-*-desktop-dark.png`), same structure as light.
Other screens using `page-header.tsx` (evaluation detail, execution detail) render with the new back link, chip and title action slot; checked by shot and the web integration tests.
