# Web app setup: plan

Written 20 Dec 2026. The v0 setup is built on the `web-app-v0` branch, except the design system. This records what we decided and what is still open.

## Goal

A web app for Malm at `app.malmhq.com`, built like the landing frontend in the product-applications repo (folder layout, lint rules and design system), and sharing its design system with the landing page. It is a single-page app on plain Vite, not a server-rendered one.

## Decisions

| Topic | Decision |
|---|---|
| Framework | Plain Vite with TanStack Router (file-based routes), as a single-page app. Not TanStack Start. The app sits behind sign-in, so server rendering adds nothing, and Start is the server framework. Moving to Start later keeps the same routes. Landing runs TanStack Start server-rendered on Cloudflare, so "built like landing" covers the folder layout, lint rules and design system, not the build setup. The app is a static build with no server runtime. |
| Versions | Latest React and Vite. Match what product-applications runs, and pin exact versions. Seen on 21 Dec 2026: landing uses React 19.2.4, Vite 8.2.2, Tailwind 4.3.3, TanStack Router 1.170.32, Biome 2.5.14, oxlint 1.85.0 and ultracite 7.2.5. The malm workspace pins Vite 8.3.7. |
| Data | `@tanstack/react-query`. React Query is the old name for the same library. |
| API client | `openapi-fetch`, with types generated from the API's OpenAPI spec by `openapi-typescript`, and `openapi-react-query` to connect it to TanStack Query. Sign-in and session use Better Auth's React client. Requests send the session cookie. |
| Forms and validation | React Hook Form and Zod 4. Form types come from the schemas in `packages/contracts`. |
| Styling | Latest Tailwind 4.x. Keep this repo and the design system on the same version. |
| Design system | The product-applications `packages/design-system`, published to public npm as `@malmhq/design-system`. Landing page and this app both install it. The source repository stays private. |
| Tests | Latest TypeScript, Vitest and Playwright. |
| Location | `apps/web` in this repo. It calls `apps/api` through `packages/contracts`. |
| Domains | `app.malmhq.com` for the app, `api.malmhq.com` for the API. |
| API access | The browser calls the API directly. The API allows CORS with credentials for `https://app.malmhq.com` only. |
| Session cookie | Scope it to `api.malmhq.com`, not `.malmhq.com`, so docs and reports subdomains never see it. |
| Hosting config | Stays in the private `malm-ops` repo. |
| Local development | The API only accepts a web app origin that is https and a subdomain of the API's parent domain, so a local app cannot call a local API cross-origin. Vite's dev proxy puts the app and the API on one origin locally. |
| Self-host packaging | The API's Docker build also builds `apps/web` and copies the static files into the image. The API serves them, and returns the app for page routes that are not `/v1` or `/api/auth`. So `malm server up` gives self-hosters the app on the same origin with no extra container. `server-images.yml` also rebuilds when `apps/web/**` changes. On cloud the app is its own static site at `app.malmhq.com`. `apps/web` builds to plain static files and knows nothing about the API server. |
| Lint for `apps/web` | Oxlint, with every Biome rule from product-applications ported over (22 Dec 2026). Biome still checks the app's CSS, HTML and JSON files, which oxlint can't read. Prettier still formats the whole repo. |
| API-served pages | The web app replaces the HTML pages the API serves today: `/sign-in`, `/device`, `/reset-password`, `/accept-invitation` and `/members`. Each API page is removed in the same change that ships its replacement. |
| Tests | Integration and end-to-end tests from the start, split the way the backend splits them. |
| API address | The app fetches a small `config.json` on start to learn the API address, so one build serves cloud and self-hosted. The API writes it for self-hosters and the cloud deploy writes its own. |
| Folder layout | Copy landing: `src/routes`, `src/features`, `src/components`, `src/lib`, `src/styles`. No `src/server`. The `#/` import alias is set up from the first commit. |
| Package manager | pnpm, like the rest of this repo. The workspace pins Vite for every package. |
| Bundle size | Use the design system as it is. No work to drop its heavy dependencies. |
| Scope of v0 | Set up `apps/web`: tooling, lint, test harness, CI, the design system wired in, and self-host packaging (the API image builds and serves the app). No product screens. Replacing the API's pages comes after v0, and the eval report pages move to the web app later still. |
| Lint for the whole repo | Oxlint lints the whole repo since 22 Dec 2026; ESLint is gone. The web rules apply to `apps/web` only (`apps/web/oxlint.config.ts`); the backend keeps its own rule set (`oxlint.config.ts`). Bringing the backend up to the same rules (no `unknown`, no abbreviations, the filename convention, no relative imports, the 50-line function limit) is a future task. Measured 21 Dec 2026: 217 of 1,032 backend source files use `unknown` and 782 use relative imports. The relative-import ban needs the `#/` alias in every backend package. |

## Design system package

The design system is published to public npm as `@malmhq/design-system`. The source stays in the private repository `malmhq/product-applications`. Only the built files are public: `index.js`, `index.d.mts`, `styles.css`, `tokens.css`, `README.md` and `package.json`.

This app installs it like any other npm package. It needs no token and no `.npmrc`, so pull requests from forks can build `apps/web`. The CLI, `@malmhq/malm`, is on npm under the same scope.

Releases come from release-please, which only releases commits that touch `packages/design-system`. The tag format is `design-system-v<version>`. The current version is 0.3.0, so the first npm release is the next version after it.

`@malmhq/design-system` returned 404 on npmjs on 20 Dec 2026, so the name is free. Duc confirmed on 21 Dec 2026 that our npm account can publish under the `@malmhq` scope.

### Changes in product-applications

Rename `@themalmicompany/design-system` to `@malmhq/design-system`. About 268 files mention the old name. Most are component imports that use it as a path alias. The config files are:

- `packages/design-system/package.json`, `tsconfig.json` (the `paths` alias), `components.json` and `tsdown.config.mts` (`alwaysBundle`).
- `apps/landing/package.json`, `apps/storybook/package.json` and `packages/feature-flags/package.json` (`workspace:*` dependency).
- `packages/next-config/index.ts` (`transpilePackages`), `.oxlintrc.json` and `bun.lock`.

Package files:

- In `packages/design-system/package.json`, remove `"private": true` and the `publishConfig` that points at GitHub Packages. Change `license` from `UNLICENSED` to `Apache-2.0`, and add the Apache-2.0 `LICENSE` file to the published files.
- `tsdown.config.mts` writes the `dist/package.json` that is actually published, in its `build:done` hook. It copies `publishConfig`, `license` and `repository`. Change it there too, and set `access: public`.
- Rewrite `packages/design-system/README.md`. It describes private GitHub Packages and a token setup, and it becomes public.
- The CHANGELOG links to commits in the private repository. Those links are dead for outside readers.
- Before the first publish, build the package and check `dist/index.js` for internal URLs and `@repo/` imports.

Publish workflow (`.github/workflows/design-system-package.yml`, called from `package-release.yml`):

- Use `registry-url: https://registry.npmjs.org` and the scope `@malmhq`.
- Publish with `npm publish ./dist --access public --ignore-scripts`. A scoped package is restricted by default, so the first publish needs `--access public`.
- Sign in to npm with trusted publishing: add `id-token: write` to the job in `design-system-package.yml` and to the `publish` job in `package-release.yml`, and drop `packages: write` and the GitHub token. It needs npm CLI 11.5.1 or later and Node 22.14.0 or later.
- On npmjs.com, the trusted publisher names owner `malmhq`, repository `product-applications` and workflow file `package-release.yml`. npm checks the calling workflow's name. The entry cannot be edited after saving, and it expires if no publish succeeds within 2 days. Source: https://docs.npmjs.com/trusted-publishers
- npm creates no provenance for a package built from a private repository. Publishing and installing work without it.
- Trusted publishing works only on GitHub-hosted runners, and the product-applications workflows run on `avrea-ubuntu-latest-2-vcpu`. Run the publish job on `ubuntu-latest`, as `release.yml` in this repo already does for `@malmhq/malm`.
- Unverified: whether the package must already exist on npm before a trusted publisher can be added. If it must, an owner publishes the first version by hand.

- Before the first publish, test the package outside the monorepo: pack it, install the tarball in `apps/web`, and render a few components. Unverified: `react-hook-form`, `zod` and `recharts` are only dev dependencies of the package, so they may be missing at runtime.
- Fonts are not in the package. Landing installs `@fontsource-variable/geist-mono` itself, so `apps/web` installs its own fonts.
- The npm trusted publisher that exists today is for `@malmhq/malm`. Entries are per package, so `@malmhq/design-system` needs its own, pointing at `product-applications`. Duc sets it up on npmjs.com when we reach the first publish.

A published version is permanent. Its version number cannot be reused after an unpublish.

### What a Tailwind 4 consumer needs

Landing today (`apps/landing/src/styles/app.css`) imports `@themalmicompany/design-system/built.css` and adds its own `@source "../**/*.{ts,tsx}"`. `built.css` imports `foundation.css` (tailwindcss, tw-animate-css, themes, base, typography, print, the typography plugin) and scans `../dist/*.js` and streamdown in the root `node_modules`. Those relative paths only work inside the monorepo.

`./built.css` exists only in the source `package.json`. It points to `styles/built.css`, which is not in `dist`. The published exports are `.`, `./styles.css` and `./tokens.css`.

For `apps/web`, two options:

1. `@import "@malmhq/design-system/styles.css"`. It is precompiled: reset, theme variables and the utilities the components use. The app needs no `@source` for the package. The app's own classes still need the app's own Tailwind. Unverified: whether two Tailwind outputs conflict (preflight and theme twice).
2. `@import "@malmhq/design-system/tokens.css"` for the theme variables only, plus the app's Tailwind and an `@source` pointing at `node_modules/@malmhq/design-system/*.js`. Unverified: `tokens.css` is only `themes.css`, so the Tailwind `@theme inline` mapping (for example `--color-background`) would not come with it.

Pick one by trying both in `apps/web`. Tailwind versions: design system 4.2.1, landing 4.3.3. The precompiled CSS in option 1 does not depend on the consumer version. Keep the versions close anyway.

### Local development

- In `apps/web/package.json` use a pnpm override or a `link:` path to the local checkout, for example `"@malmhq/design-system": "link:../../../product-applications/packages/design-system/dist"`. Run `bun run build:package` there first, since the exports point to `dist`. Do not commit the link.
- Link `dist`, not the package root, because the root exports are the workspace ones.
- A linked package resolves `react` from its own `node_modules`, which can load two copies of React and break hooks. In Vite set `resolve.dedupe: ["react", "react-dom"]`. Peer range is `^19.2.4`, so `apps/web` must be on React 19.2.4 or later.

- Run the app against the local API through Vite's dev proxy, so both share one origin (see the Local development row in Decisions).

## Router

Source: https://tanstack.com/router/latest/docs/framework/react/installation/with-vite

- Install `@tanstack/router-plugin` and add `tanstackRouter({ target: 'react', autoCodeSplitting: true })` from `@tanstack/router-plugin/vite` to `vite.config.ts`, before the React plugin. It reads routes from `src/routes` and writes `src/routeTree.gen.ts`.
- Exclude `src/routeTree.gen.ts` from oxlint, Prettier and the unused-code check.
- Page routes on cloud: a single-page app needs its static host to return `index.html` for any path that is not a file. The cloud hosting config in `malm-ops` must set that rewrite. The self-host packaging already covers it for the API.
- Sign-in guard: protected routes sit under one pathless layout route (for example `_authenticated`). Its `beforeLoad` checks the session from router context and throws `redirect()` to the sign-in route. This needs no `useEffect`. The guard is not a security boundary: the API authorizes every request. Source: https://tanstack.com/router/latest/docs/framework/react/guide/authenticated-routes
- Data loading: the `QueryClient` goes in router context. Route loaders load the query, and components read it with `useSuspenseQuery`. The docs' error-reset example calls `useQueryErrorResetBoundary` inside an effect, which our `useEffect` ban forbids, so reset in the retry handler instead. Unverified until built. Source: https://tanstack.com/router/latest/docs/framework/react/guide/external-data-loading

## Lint rules for `apps/web`

Copied from product-applications at commit `bc45c7b` (20 Dec 2026), then ported to oxlint on 22 Dec 2026: the GritQL plugins became library rules where one exists (ESLint's `no-restricted-syntax` selectors in `apps/web/oxlint.config.ts`, `no-restricted-imports`, `no-restricted-globals`, `no-alert`, `shadcn/no-arbitrary-values`) and custom rules in `lint/web/rules/` where none does. Biome rules with no oxlint or library equivalent are ported there too, and `lint/web/biome-equivalents.ts` maps every Biome rule to the oxlint rules that replace it.

- `useEffect` and `useLayoutEffect` are banned from the first commit. Derive during render, use `useSyncExternalStore`, or attach work to a ref callback or an event handler. The ban is a `no-restricted-syntax` selector in `apps/web/oxlint.config.ts`. Landing has small replacement hooks to copy when needed: `use-hydrated`, `use-interval`, `use-prefers-reduced-motion`, `use-window-origin`.
- Design system: icons only from Phosphor, no arbitrary Tailwind values, no native browser dialogs, no direct `scroll` listeners, and the `@shadcn/lint` rules (no raw colors, no inline styles, no restyling components, no unknown classes).
- Code shape: 300 lines per file, 50 lines per function, a complexity limit, a parameter limit, arrow-function style, braces on every block, exhaustive switches.
- Types: no `any`, no `unknown`, no unsafe type assertions, separate type imports.
- Naming: no abbreviations, a filename convention, CONSTANT_CASE in constants files.
- Imports: no relative imports. Use the `#/` subpath alias from the app's `package.json`.
- React: no functions, arrays or objects created inline as props.
- Copy: no em-dash or middle-dot separators.
- oxlint runs with `--deny-warnings`, so warnings fail.

The oxlint config extends the Ultracite presets `ultracite/oxlint/core` and `react`.

## API client

The spec is `docs/site/reference/openapi.json`, OpenAPI 3.1. `registerOpenApi` in `apps/api/src/openapi/openapi.ts` (called from `apps/api/src/server.ts`) builds it from the Zod route schemas with `@fastify/swagger`, and `app.swagger()` returns it.

- It is built without a running database. `apps/api/src/openapi/openapi.test.ts` builds the servers with an unused pool, checks the committed file equals the generated document, and rewrites the file when run with `OPENAPI_WRITE=1`. The web app can generate types from the committed file.
- Every route under `/v1` is in the spec: 58 operations, each with a success response schema and a shared error response. Request bodies, query and path parameters are included. Components are named from `@malm/contracts` and `@malm/eval-contracts`.
- Not in the spec: the Better Auth routes `/api/auth/*`, the HTML pages (`/sign-in`, `/device`, `/reset-password`, `/accept-invitation`, `/members`), `/health/ready` and the private listener routes. The web app uses the Better Auth React client for sign-in.
- The only declared security scheme is `bearer`. Session cookie login on `/v1` (set only with a web app origin) is not described. Routes carry `x-malm-access`.
- Decided 21 Dec 2026: declare the session cookie as a second security scheme in `apps/api/src/openapi/openapi.ts`, since it is how the web app calls the API.
- Unverified: whether the committed file is current. The test could not run in this checkout (`isFluentSchema` TypeError from `@fastify/swagger`); CI runs it.

## Tests

The backend has three levels: unit tests next to the code, `*.integration.test.ts` suites in `tests/` that run against a real disposable Postgres, and the black-box suite that runs against the Docker stack from `malm server up` and imports nothing from `apps/` or `packages/`. The web app follows the same split.

- Unit: Vitest, next to the code.
- Integration: Playwright drives the app against a real API with a disposable Postgres and the fake SMTP server, using the fixtures in `tests/support`. Runs in `integration.yml`.
- End to end: Playwright drives the app served by the API image in the Docker stack from `malm server up`. Lives in `tests/black-box` and runs in `black-box.yml`.
- No mocked API.
- `tests/README.md` gets a row in its core flow map for each web app flow.

The integration tests for the API's own pages (`built-in-auth-device-pages`, `built-in-auth-page-forms`, `built-in-auth-invite-form`) are deleted with the pages they cover.

## CI split

Today one rule exists: a pull request that changes only `docs/site/**` and `*.md` skips code CI, decided by `.github/scripts/select-code-changes.sh`. The same script decides the new areas.

- Docs only: the docs job only.
- Web: runs when `apps/web/**` changes, or what the app depends on: `apps/api/**`, `packages/contracts/**` and the OpenAPI spec.
- Backend: runs when anything outside `apps/web/**` and docs changes.
- Shared files (root `package.json`, lockfile, lint config, workflows): run everything.

`server-images.yml` also rebuilds when `apps/web/**` changes. Today it lists only API paths.

Web CI lives in its own `web.yml`: lint, build, unit tests and Playwright integration. End to end stays in `black-box.yml`.

## Repo checks

The unused-code, architecture, structure and vocabulary checks have never run on frontend code. Expect config work when `apps/web` joins `pnpm check`.

## Open

- CSS option: resolved. `apps/web` imports `styles.css` after the app's Tailwind. `tokens.css` plus `@source` left components unstyled, because `--color-background` and the other theme mappings are missing.
- Cookie scope: resolved. The parent-domain sharing was removed in #660; the cookie stays on the API host and the app's calls still send it.
- Which screens come first after v0. To be discussed later.
