# Web app v2: requirements

Status: requirements only, 21 Dec 2026. No plan yet. Comes after
`web-app-v1.md`.

## 1. Cost, turns and "vs median" on trial detail

- Trial detail shows cost, turns and effort (action count) next to time.
- Each number shows how it compares with the median for that scenario.
- The runner does not capture these today. They must be recorded per trial.

## 2. Richer check details

- Each check shows the matched command and an evidence excerpt.
- Each assertion shows its own pass or fail.
- Each check shows its own "running" or "queued" state. Today it is per trial.
- "View in trace" opens the exact trace step for a finding.
- The trace shows "requirement failed" and "expectation failed" events in place.

## 3. Members and reset-password screens

- The web app has a members screen: list, invite, change role, remove.
- The web app has a reset-password screen at `/reset-password?token=`, so
  links already sent keep working.
- After that, the API's last two HTML pages are removed.

## 4. Agent claim-code flow

- An agent can sign up to Malm on its own, before the user has an account.
- The agent gets a 6-digit code. The user types it in the web app to take over
  what the agent created.
- Needs abuse limits: a limited number of tries, a lockout, expiry after 24
  hours and deletion of unclaimed data.
- Screens are designed in Figma: "Login & Signup", section "Agent signup and
  claim", including connected agents and revoke.

## 5. Admin control over domain joining

- An admin can turn off automatic joining by company email.
- An admin can change the organization's domain.
- A new user who ends up with no organization gets one. Today the domain rule
  runs once, when the user is created; if it fails there, nothing retries it.
  A retry must not put back a member an admin removed.

## 6. Executions list extras

- Search by pass rate, for example `passRate:<0.8`.
- A p50 duration chip per row.
