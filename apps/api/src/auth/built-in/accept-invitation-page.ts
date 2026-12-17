import type { FastifyReply } from 'fastify';
import { sendPage, type HtmlPage } from './page-shell.ts';
import { type PageSocial, withSocialSignIn } from './social-page.ts';
import { acceptInvitationScript } from './accept-invitation-page-script.ts';

/**
 * The only account-creation UI: an invitation is bound to the invited email, so
 * accepting it is what authorizes the new account, which is created by
 * `POST /api/auth/invitation/register` (no email in the form). A signed-in
 * visitor sees the organization, role and inviter before choosing; a different
 * signed-in email is refused by the server and told to sign out.
 */
const acceptInvitationPage: HtmlPage = {
  title: 'Accept your invitation',
  body: `      <h1>Join your organization</h1>
      <p class="lede">Accept the invitation to use Malm with your organization.</p>
      <div id="status" class="status" role="status" aria-live="polite"></div>
      <noscript>
        <p class="status error">This page needs JavaScript. Enable it and reload.</p>
      </noscript>

      <section id="invitation-section" aria-labelledby="invitation-heading" hidden>
        <h2 id="invitation-heading" tabindex="-1">Your invitation</h2>
        <dl>
          <dt>Organization</dt>
          <dd id="invitation-organization"></dd>
          <dt>Role</dt>
          <dd id="invitation-role"></dd>
          <dt>Invited by</dt>
          <dd id="invitation-inviter"></dd>
          <dt>Invited email</dt>
          <dd id="invitation-email"></dd>
        </dl>
        <div class="actions">
          <button type="button" id="accept-button">Accept</button>
          <button type="button" id="decline-button" class="secondary">Decline</button>
        </div>
      </section>

      <section id="signed-out-section" aria-labelledby="sign-in-heading" hidden>
        <h2 id="sign-in-heading">Sign in</h2>
        <p>Sign in with the email address this invitation was sent to.</p>
        <form id="sign-in-form" method="post">
          <label for="email">Email</label>
          <input id="email" name="email" type="email" autocomplete="username" required />
          <label for="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            autocomplete="current-password"
            required
          />
          <button type="submit" id="sign-in-button">Sign in</button>
        </form>

        <h3 id="sign-up-heading">Create your account</h3>
        <p class="hint">New to Malm? Create an account for the email this invitation was sent to.</p>
        <form id="sign-up-form" method="post" aria-labelledby="sign-up-heading">
          <label for="sign-up-name">Name</label>
          <input id="sign-up-name" name="name" type="text" autocomplete="name" required />
          <label for="sign-up-password">Password</label>
          <input
            id="sign-up-password"
            name="password"
            type="password"
            autocomplete="new-password"
            minlength="8"
            required
          />
          <button type="submit" id="sign-up-button">Create account</button>
        </form>
      </section>

      <section id="wrong-account-section" aria-labelledby="wrong-account-heading" hidden>
        <h2 id="wrong-account-heading" tabindex="-1">This invitation belongs to another account</h2>
        <p>
          You are signed in as <span id="wrong-account-email"></span>. Sign out and sign in with the
          email address this invitation was sent to.
        </p>
        <button type="button" id="wrong-account-sign-out" class="secondary">Sign out</button>
      </section>

      <section id="already-member-section" aria-labelledby="already-member-heading" hidden>
        <h2 id="already-member-heading" tabindex="-1">You are already a member</h2>
        <p>You already belong to <span id="already-member-organization"></span>.</p>
        <p><a href="/members">Go to your organization members</a></p>
      </section>

      <section id="invalid-section" aria-labelledby="invalid-heading" hidden>
        <h2 id="invalid-heading" tabindex="-1">This invitation is invalid, expired or cancelled</h2>
        <p>Ask your organization admin for a new invitation.</p>
        <p id="invalid-members-link" hidden>
          If you already accepted it, <a href="/members">go to your organization members</a>.
        </p>
      </section>

      <section id="done-section" aria-labelledby="done-heading" hidden>
        <h2 id="done-heading" tabindex="-1">Invitation declined</h2>
        <p>You did not join the organization. You can close this page.</p>
      </section>`,
  script: acceptInvitationScript,
};

/** Sends the page with its per-response nonce and headers. */
export const sendAcceptInvitationPage = (reply: FastifyReply, social?: PageSocial) =>
  sendPage(reply, withSocialSignIn(acceptInvitationPage, social, 'socialCurrentPage()'));
