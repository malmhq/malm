# Web app v1

Status: draft, 21 Dec 2026. Follows `web-app-setup.md` (v0, the empty app).
Backend facts come from a code read on `main`; nothing was run.

## Goal

A person can sign in to Malm in the browser and look at their evaluations,
executions and trials. The web app replaces three of the API's HTML pages.

Out of v1: members and reset-password screens, cost and turns numbers, the
agent claim-code flow. See "Next plan".

## What the user gets

**Sign in**

- Sign in with an email code. No password. Google and GitHub stay.
- Sign-up is open. A company email joins its company's organization as a
  member. A new domain, or a public one such as Gmail, gets a new organization.
- Invites work as today.
- The app says "organization", never "workspace".

**Agent setup**

- The sign-in screen offers a prompt to copy, like the landing page's
  "fetch `onboarding.md` and follow it".
- The agent installs the CLI and runs `malm login`. The user clicks approve in
  the web app.
- The prompt covers both cloud (default) and self-host.

**Evaluations**

- Empty state, evaluations list, evaluation detail (scenarios, executions),
  executions list, execution detail, trial detail (overview, reviews, trace).
- Desktop and mobile, light and dark.
- Trial detail shows time, each check's name, limit, verdict and explanation,
  the reviews and the trace.

Design: Figma file "Platform", pages "Login & Signup" and "Evaluations V2".
Use the web sign in, join invite and CLI login sections. Skip "Agent signup
and claim" and "Join by domain".

## Current gap

- Sign-in needs a password, and email sign-up is closed (`disableSignUp: true`).
- Organizations have no domain, so nobody can join by company email.
- The results and trace routes skip authentication when there is no
  `Authorization` header (`public_run` in `apps/api/src/auth/request-auth.ts`).
  The cookie is never read, so the web app gets 404 on a private run.
- The list routes return thin rows and have no search or filters.
- The CLI, emails and report pages link to the API's HTML pages.
- `onboarding.md` only describes self-host.

## Roadmap

Stages 1 and 2 are backend and can run at the same time. Stage 3 starts on the
existing routes and picks up stage 2's fields when they land. Stage 4 is last.

| Stage | Result | Needs |
|---|---|---|
| 1. Sign-in backend | Email code, open sign-up, domain rule | v0 merged |
| 2. Data backend | Cookie on results and trace, richer lists | v0 merged |
| 3. Screens | Sign-in and evaluations screens | 1 for sign-in, 2 for lists |
| 4. Switch over | Links point to the web app, three HTML pages removed, docs and command output updated | 3 |

## Stage 1: sign-in backend

**1.1 Email code sign-in**

- Change: add Better Auth's email one-time-code plugin in
  `apps/api/src/auth/built-in/auth-config.ts`. Send the code with the existing
  mail sender. Enable it only when a mail server is configured; otherwise
  password sign-in stays as it is.
- Why: one email field, no password, and the code proves the address.
- Verify: an integration test signs in with a code read from the fake SMTP
  server. With no mail server, password sign-in still works.

**1.2 Open sign-up with the domain rule**

- Change: a first sign-in with a code creates the user. Then:
  - the email domain belongs to an organization: add the user as a member;
  - otherwise: create an organization and store the domain on it;
  - a public domain (a small fixed list: Gmail, Outlook, Yahoo and similar):
    create an organization and store no domain.
  Add a `domain` column on the organization, unique when set. Google and
  GitHub sign-up follow the same rule.
- Why: teams land in one organization without invites. Public domains must not
  share one.
- Verify: tests for the three cases, and a second user from the same company
  domain lands in the first user's organization.

Cloud and self-host behave the same: open sign-up with the domain rule
whenever a mail server is configured. The one difference is automatic. A
server with no mail server cannot send codes, so it keeps password sign-in
with accounts created by the admin, as today. Without a code the email is not
proven, so the domain rule must not run there. The operator can still close
sign-up with `SIGN_UP_OPEN=0`.

No migration for existing organizations: there are no users yet, so clean the
cloud database if needed.

## Stage 2: data backend

**2.1 Results and trace read the cookie**

- Change: in `request-auth.ts`, a `public_run` request with a session cookie
  authenticates as that member. No cookie and no header keeps today's public
  behaviour.
- Why: trial detail and the execution grid depend on these two routes.
- Verify: a signed-in member reads a private run's results and trace; a
  signed-out request still gets 404.

**2.2 Evaluations list**

- Change: `GET /v1/orgs/:orgId/evaluations` gains `q` (name search) and returns
  scenario count, agents, last execution status and time. Order: last executed,
  newest first.
- Verify: route tests for search, the new fields and the order.

**2.3 Executions list**

- Change: `GET /v1/orgs/:orgId/executions` returns evaluation name and version,
  passed/total (trials done/total while running), agents and duration. Add
  filters `status`, `agent`, `scenario` and a time range. Add the typed 200
  schema that `GET .../executions/:id` lacks.
- Verify: route tests per filter; the generated web client has real types.

**2.4 CLI uses the same fields**

- Change: `malm eval list` and `malm execution list` show the new fields and
  accept the new filters.
- Verify: CLI tests against the new responses.

## Stage 3: screens

All in `apps/web`, with `@malmhq/design-system`, under the v0 rules (typed API
client, `_authenticated` layout, no `useEffect`).

**3.1 Sign-in**

- Sign up / log in (one flow), enter code, Google and GitHub buttons, the
  agent prompt card.
- Join invite at `/accept-invitation?id=`, including the signed-out invitee.
- CLI approve at `/device`, with success, cancelled and timeout screens. The
  code lasts 30 minutes; the copy must say so.
- Two screens have no Figma design. Build them in code from the existing
  patterns; the owner reviews them in the running app:
  - Enter your code: "Check your email", the address the code went to, a
    6-digit input, "Continue", "Resend code", "Use a different email". States:
    default, wrong code, code expired. Model it on Figma's "Claim, type the
    code".
  - Join invite, signed out: the invite line (who invited you, to which
    organization), then the sign-in card. The person joins after signing in.
    Model it on "Join invite" and "Claim sign in".
- Verify: Playwright signs up with a code, accepts an invite, and approves a
  CLI login.

**3.2 Evaluations**

- Empty state, evaluations list with search, evaluation detail with the
  scenario canvas and executions tab.
- Executions list with filters, execution detail (completed and in progress).
- Trial detail: overview, reviews, trace, with the pending, ungradable and
  trace-error states. Check name and limit come from the evaluation config.
  Time only; no cost, turns or median cards.
- Mobile navigation menu.
- Verify: Playwright opens a finished run and a running run end to end, on
  desktop and mobile sizes.

## Stage 4: switch over

**4.1 Links point to the web app**

- Change: the web app serves `/sign-in`, `/device` and `/accept-invitation` at
  the same paths, so links already sent keep working. Report pages redirect to
  the web app's sign-in. After sign-in the user lands on evaluations, not
  `/members`.
- Verify: an old invitation link and a `malm login` link both open the web app.

**4.2 Remove three HTML pages**

- Change: delete the API's sign-in, device and accept-invitation pages and
  their scripts. Keep `/members` and `/reset-password`.
- Verify: the black-box suite passes on a `malm server up` stack.

**4.3 Onboarding prompt**

- Change: `onboarding.md` on the landing site (repo `product-applications`)
  gets a cloud path: install the CLI, run `malm login`, the user approves in
  the browser. The self-host path stays. The sign-in screen's prompt points
  to it.
- Verify: an agent given the prompt reaches a signed-in CLI on cloud without
  seeing a secret.

**4.4 Docs and command output mention the web app**

Deferred from v0 on purpose: the v0 app is a placeholder, so nothing
user-facing points to it yet.

- Change:
  - `malm server up` and `malm server status` name the server address as the
    place to open the app in a browser (human output and the JSON `next`).
  - README: one short part saying the server comes with a web app at its
    address, and what a person can do there.
  - `docs/site` self-host and guide pages: wherever a page sends the reader to
    an API HTML page (`/sign-in`, `/device`, `/accept-invitation`), describe
    the web app screen instead. `/members` and `/reset-password` keep their
    current text, because those pages stay in v1.
  - `docs/site/self-host/users-and-passwords.mdx`: the "Sign in from a web
    app" part explains the two setups in plain words: the app the server
    serves itself (no setting), and a separately hosted app (`WEB_APP_ORIGIN`).
  - Contributor docs: a short part in `CONTRIBUTING.md` or
    `apps/web/README.md` on running `apps/web` against a local API and its
    lint rules.
- Rule: each change that replaces an API page updates the doc that points to
  that page in the same pull request. This item collects whatever is left.
- Why: before real screens exist, telling people to open the app sends them to
  a dead end.
- Verify: a reader review of the changed pages, and the black-box suite checks
  the new `next` line of `malm server up`.

**4.5 The cloud API does not serve the app**

- Change: on cloud the app lives only at `app.malmhq.com`. Today the API image
  serves the app wherever its files exist, so `api.malmhq.com` serves it too
  and takes the session cookie from its own origin. Stop both on cloud. One
  way with no new setting: when `WEB_APP_ORIGIN` is set, the API does not
  serve its built-in app.
- Why: one address for the app, and the cookie is used from one origin only.
- Verify: with `WEB_APP_ORIGIN` set, a page route on the API returns 404 and
  a cookie request from the API's own origin is refused; `malm server up`
  still serves the app.

## Final verification

- `pnpm check`, the integration suite and the black-box suite.
- Success path: sign up with an email code, approve `malm login`, run an eval
  from the CLI, open its trial trace in the browser.
- Safety path: a signed-out browser cannot read a private run, and a Gmail
  user never lands in another Gmail user's organization.

## Next plan

1. Cost, turns and "vs median" numbers on trial detail. Needs new data from
   the runner.
2. Check evidence, per-assertion results and "View in trace" links.
3. Members and reset-password screens, then remove the last two HTML pages.
4. Agent claim-code flow: the agent signs up alone and the user claims it
   later with a code. Large and security-sensitive; its own plan.
5. Admin control over domain joining (turn off, change domain).
6. The `passRate:` search token and the p50 duration chip on the executions
   list.
