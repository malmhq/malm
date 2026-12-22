import type { FastifyReply } from 'fastify';
import { sendPage, type HtmlPage } from './page-shell.ts';
import { membersScript } from './members-page-script.ts';
import { inviteScript } from './members-invite-script.ts';
import { rolesScript } from './members-roles-script.ts';
import { type PageSocial, withOrganizationForm } from './social-page.ts';

/**
 * The signed-in member view: the organizations the user belongs to, the active
 * one's members and its pending invitations. Owners and admins get Remove on the
 * rows the server allows, a role selector, a form that invites up to 20 people
 * (emailing them when the server has mail) and Cancel on pending invitations; members see the same list read-only. The page never
 * decides authority alone: every action still runs the plugin's permission check.
 */
const membersPage = (appOrigin: string): HtmlPage => ({
  title: 'Organization members',
  body: `      <h1>Organization members</h1>
      <p class="lede">See who belongs to your organization and manage its members.</p>
      <div id="status" class="status" role="status" aria-live="polite"></div>
      <span id="invitations-error" class="status error" role="status"></span>
      <noscript>
        <p class="status error">This page needs JavaScript. Enable it and reload.</p>
      </noscript>

      <section id="signed-out-section" aria-labelledby="signed-out-heading" hidden>
        <h2 id="signed-out-heading" tabindex="-1">Sign in to continue</h2>
        <p>Sign in with your Malm account.</p>
        <p><a href="${appOrigin}/sign-in">Go to sign in</a></p>
      </section>

      <section id="no-organization-section" aria-labelledby="no-organization-heading" hidden>
        <h2 id="no-organization-heading" tabindex="-1">No organization yet</h2>
        <p>You are not a member of any organization. Ask your organization admin for an invitation.</p>
        <button type="button" id="no-organization-sign-out" class="secondary">Sign out</button>
      </section>

      <section id="organization-section" aria-labelledby="active-organization" hidden>
        <h2 id="active-organization" tabindex="-1"></h2>
        <div id="selector-wrap" hidden>
          <label for="organization-select">Organization</label>
          <select id="organization-select"></select>
        </div>
        <p id="your-role" class="hint"></p>
        <table>
          <caption>Members</caption>
          <thead>
            <tr>
              <th scope="col">Member</th>
              <th scope="col">Role</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody id="member-rows"></tbody>
        </table>
        <div id="invite-wrap" hidden>
          <h3 id="invite-heading">Invite someone</h3>
          <form id="invite-form" method="post" aria-labelledby="invite-heading">
            <label for="invite-emails">Emails</label>
            <textarea id="invite-emails" name="emails" rows="3" autocomplete="off" required></textarea>
            <p class="hint">One per line or separated by commas. Up to 20.</p>
            <label for="invite-role">Role for everyone</label>
            <select id="invite-role" name="role">
              <option value="member">member</option>
              <option value="admin">admin</option>
            </select>
            <button type="submit" id="invite-button">Invite</button>
          </form>
          <div id="invite-result" hidden>
            <p class="hint">Links work for 48 hours. This page does not show them again.</p>
            <ul id="invite-items"></ul>
          </div>
        </div>
        <div id="invitations-wrap" hidden>
          <h3 id="invitations-heading">Pending invitations</h3>
          <ul id="invitation-items" aria-labelledby="invitations-heading"></ul>
        </div>
        <button type="button" id="sign-out-button" class="secondary">Sign out</button>
      </section>`,
  script: [membersScript, inviteScript, rolesScript].join('\n'),
});

/** Shown once, after a person creates their organization on an open server. */
const nextSteps = `
      <section id="next-steps-section" aria-labelledby="next-steps-heading" hidden>
        <h2 id="next-steps-heading" tabindex="-1">Your organization is ready</h2>
        <ol>
          <li>Install the CLI: <code>npm install -g @malmhq/malm</code></li>
          <li>Sign in to this server: <code id="next-steps-login"></code></li>
          <li>Add a sandbox key: <code>malm secrets add NAME --use sandbox --from-env VARIABLE</code></li>
          <li>Add an AI login: <code>malm ai-providers add claude-plan</code></li>
          <li>Run your first eval: <code>malm eval setup --init</code>, then <code>malm eval execute --evaluation EVAL_ID</code></li>
        </ol>
        <p><a href="https://docs.malmhq.com/getting-started">Read the getting started guide</a></p>
      </section>`;

const nextStepsScript = `
        var nextStepsSection = document.getElementById('next-steps-section');
        document.getElementById('next-steps-login').textContent =
          'malm --api-origin ' + window.location.origin + ' login';`;

const withNextSteps = (page: HtmlPage, social: PageSocial | undefined): HtmlPage =>
  social && social.providers.length > 0
    ? { ...page, body: page.body + nextSteps, script: page.script + nextStepsScript }
    : page;

/** Sends the page with its per-response nonce and headers. */
export const sendMembersPage = (reply: FastifyReply, appOrigin: string, social?: PageSocial) => {
  const page = withOrganizationForm(withNextSteps(membersPage(appOrigin), social), social);
  return sendPage(reply, {
    ...page,
    script: `        var appOrigin = ${JSON.stringify(appOrigin)};\n${page.script}`,
  });
};
