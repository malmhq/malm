# Built-in authentication

This module is Malm's identity service. It runs a Better Auth instance on the
API's public listener at `/api/auth/*` and verifies every API credential:
browser sessions, CLI login tokens and `malm_` organization API keys. Startup
fails unless `AUTH_DATABASE_URL` (the `malm_auth` role), `BETTER_AUTH_SECRET`
(at least 32 characters) and `BETTER_AUTH_URL` (the public API URL) are set.
User-facing steps are in
[Users and passwords](https://docs.malmhq.com/self-host/users-and-passwords).

## Flows

- **Accounts.** Password sign-in is invite-only. There is no password sign-up
  and no public organization creation (`auth-config.ts`). The operator
  command in `admin.ts` (`pnpm --filter @malm/api auth:admin`) creates the first
  admin and prints invitations, reset links and unlocks.
  Owners and admins also invite up to 20 people at once on `/members`, one
  Better Auth `invite-member` call each, and change roles with
  `update-member-role` (Better Auth refuses an admin touching an owner; the
  database trigger `auth.keep_one_owner()` refuses any change that would leave
  an organization without an owner, even for two simultaneous requests, and the
  API answers 409 `LAST_OWNER`); both paths share the 48-hour lifetime and
  replace an earlier pending link for the same email.
- **Email.** Optional, set by `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
  `SMTP_PASSWORD` and `SMTP_FROM` together (`mail.schema.ts`; a partial set stops
  startup). `mail.ts` sends with Nodemailer: port 465 is implicit TLS, every
  other port needs STARTTLS, and the password never goes out in clear text.
  It fills Better Auth's `sendInvitationEmail` (`invitation-mail.ts`, which
  adds `mail: "sent" | "failed"` to the `invite-member` response so the page
  can say what happened). A failed send never loses the invitation, and only its
  error code is logged. The operator `invite` and `reset-link` send their own
  links too and print `mail`; the browser reset endpoint stays off. Without the
  settings nothing is sent.
- **Google and GitHub.** Optional, set by a client ID and secret pair each
  (`social.ts`, `config.schema.ts`); a half-set pair stops startup and with none
  set nothing changes. Only a provider-verified email is accepted. A provider
  sign-in whose email matches an existing account opens it; when that account's
  email is unverified (invitations create such accounts, possibly with a
  password the inviter knows) the link hook first removes the password and reset
  links, ends every session and CLI login, and marks the email verified in one
  transaction. A password sign-in, password change, device approval or CLI
  exchange that was already running re-checks afterwards that its password or
  login still exists, and gives up the new access if not (`access-recheck.ts`).
  Provider tokens are not stored, and the auth log drops error parameters
  (`auth-logger.ts`). A new person with no invitation can sign up by a provider or an emailed code; a new user with a proven email whose exact domain an organization owns chooses between joining it and having their own, and otherwise gets one (`domain-organization.ts`, `domain-choice.ts`, unique `organization.domain`; public domains get none, and with `organization.domain_join` off the person gets a private organization instead). Only the first proven sign-up sets `user.domain_choice_pending`, and any membership clears it (trigger `auth.end_domain_choice()`), so a removed member is never offered a rejoin. A pending invitation wins over the choice and over making an organization, whatever the domain; the web app keeps the `redirect` (such as `/device?user_code=…`) through both. A person can also create one more organization (`self-serve-organization.ts`, limited by the unique
  `organization.created_by_user_id`). `/members` adds the create-organization
  form in `social-page.ts`.
- **Invitations.** Accepting creates the account for the invited email only
  (`invitation-register.ts`). Invitations expire after 48 hours, the plugin
  default.
- **CLI login.** `malm login` uses the RFC 8628 device grant. The user approves
  the code for one organization on the web app's `/device` screen (`cli.ts`).
- **Browser pages.** `/members` uses `page-shell.ts`. `/sign-in`, `/device`,
  `/accept-invitation` and `/reset-password` belong to the web app (`apps/web`);
  with `WEB_APP_ORIGIN` set, the API redirects `/reset-password` there for old links.
  Browser reports use the same session (`browser-session.ts`),
  and send a visitor without one to the web app's `/sign-in`.

## Organization API keys

Members list keys, and owners and admins also create and revoke them, through
`/v1/orgs/:org/api-keys` with a CLI login (`malm api-keys`). API keys cannot
manage keys. The routes are in `api-key-routes.ts` and the rules in `api-key.ts`.

## Security rules

- Passwords use Better Auth's default hasher and length rules, at least 8
  characters (`index.ts`, `invitation-register.ts`).
- Reset and set-password links are single use, last one hour, are stored hashed,
  and end the user's sessions and CLI logins (`auth-config.ts`).
- Five failed sign-ins for one email and client address within 15 minutes lock
  that pair for 15 minutes, and fifty failed sign-ins for one email across every
  client address lock the account for 15 minutes, for unknown emails too
  (`lockout.ts`). A successful sign-in clears only its own email and client
  address, not the account-wide count; the operator unlock clears both. Behind a
  self-host reverse proxy or ingress that does not forward the client address,
  every client shares the proxy's address, so the per-address lock acts per
  account. The client IP is the public listener's `request.ip`: the socket peer,
  or the address a trusted proxy forwarded, never a client-supplied header.
  IPv6 is keyed by /64.
- Rate limits are on in every environment and stored in the database; email
  sign-in allows 30 requests per minute per address (`auth-config.ts`).
- Origin checks stay on even when `NODE_ENV=test` (`auth-config.ts`). Cookies use
  Better Auth's defaults: `HttpOnly`, `SameSite=Lax` and host-only.
- CLI access tokens last one hour and refresh tokens 30 days. Only SHA-256 hashes
  are stored, and reusing a refresh token revokes the whole login (`cli-token.ts`).
- API keys expire after 90 days unless the admin picks 1 to 365 days or no expiry, carry the `malm_` prefix and are stored as
  hashes; the secret is shown once (`api-key.ts`).
- Membership is re-read from `auth.member` on every request, so removing a
  member ends their access at once (`membership.ts`).
- Identity tables live in the `auth` schema (`database/schema.ts`). Other
  runtime roles get no access, and startup refuses an auth pool that is not
  `malm_auth` (`checkAuthRole` in `index.ts`).
- One-time sign-in (`local-sign-in.ts`) is off unless `LOCAL_SIGN_IN=1`, which only `malm server up`
  sets, and only with no public origin, publish address or `TRUSTED_PROXY`; a Billing tab (Malm
  Cloud) keeps it off too. No request header can turn it on. The address must also be plain http on
  loopback with no separate web app origin. Only the operator command `sign-in-token`, run inside
  the API container, mints a token: single use, two minutes, stored hashed, for the organization's
  owner. `/local-sign-in` requires the server's own `Origin`, leads only to the hand-off dialogs,
  keeps a locked account locked, rate limits its own page's tries and makes the same session a
  password does.

## Tests

Unit tests sit next to the code: `pnpm vitest run apps/api/src/auth/built-in`.
The integration tests `tests/api/built-in-auth-*.integration.test.ts` need a
disposable PostgreSQL cluster in `MALM_TEST_DATABASE_URL` and skip without it.
