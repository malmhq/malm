import type { FastifyReply } from 'fastify';
import { sendPage, type HtmlPage } from './page-shell.ts';
import { membersScript } from './members-page-script.ts';

/**
 * The signed-in member view: the organizations the user belongs to, the active
 * one's members and its pending invitations. Owners and admins get Remove on the
 * rows the server allows; members see the same list read-only. The page never
 * decides authority alone: every action still runs the plugin's permission check.
 */
const membersPage: HtmlPage = {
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
        <p><a href="/sign-in">Go to sign in</a></p>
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
        <div id="invitations-wrap" hidden>
          <h3 id="invitations-heading">Pending invitations</h3>
          <ul id="invitation-items" aria-labelledby="invitations-heading"></ul>
        </div>
        <button type="button" id="sign-out-button" class="secondary">Sign out</button>
      </section>`,
  script: membersScript,
};

/** Sends the page with its per-response nonce and headers. */
export const sendMembersPage = (reply: FastifyReply) => sendPage(reply, membersPage);
