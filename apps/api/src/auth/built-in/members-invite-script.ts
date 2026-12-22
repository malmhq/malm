/**
 * The pending invitations, invite form and Cancel button of the members page. It runs in the same
 * script block right after `membersScript`: those functions and `state` are
 * shared, and the page's first request resolves only after these lines ran.
 */
export const inviteScript = `        var inviteWrap = document.getElementById('invite-wrap');
        var inviteForm = document.getElementById('invite-form');
        var inviteEmails = document.getElementById('invite-emails');
        var inviteRole = document.getElementById('invite-role');
        var inviteButton = document.getElementById('invite-button');
        var inviteResult = document.getElementById('invite-result');
        var inviteItems = document.getElementById('invite-items');
        var inviteLimit = 20;

        function clearInviteResults() {
          inviteResult.hidden = true;
          inviteItems.replaceChildren();
        }

        function renderInvitations(invitations) {
          invitationItems.replaceChildren();
          invitations.forEach(function (invitation) {
            var item = document.createElement('li');
            var expires = new Date(invitation.expiresAt);
            item.textContent =
              invitation.email +
              ' — ' +
              roleLabel(invitation.role) +
              ' — expires ' +
              (isNaN(expires.getTime()) ? invitation.expiresAt : expires.toLocaleString());
            item.appendChild(document.createTextNode(' '));
            item.appendChild(cancelButton(invitation));
            invitationItems.appendChild(item);
          });
          invitationsWrap.hidden = invitations.length === 0;
        }

        async function loadInvitations() {
          inviteWrap.hidden = !isAdminRole(state.role);
          if (!isAdminRole(state.role)) {
            invitationsWrap.hidden = true;
            return;
          }
          var result = await request(
            '/api/auth/malm/organization/pending-invitations?organizationId=' +
              encodeURIComponent(state.organizationId)
          );
          if (!result.ok || !Array.isArray(result.body)) {
            invitationItems.replaceChildren();
            invitationsError.textContent =
              'Could not load pending invitations. Reload the page to try again.';
            invitationsWrap.hidden = false;
            return;
          }
          renderInvitations(result.body);
        }

        function cancelButton(invitation) {
          var button = document.createElement('button');
          button.type = 'button';
          button.className = 'secondary';
          button.textContent = 'Cancel';
          button.setAttribute('aria-label', 'Cancel the invitation for ' + invitation.email);
          button.addEventListener('click', function () {
            cancelInvitation(invitation, button);
          });
          return button;
        }

        async function cancelInvitation(invitation, button) {
          button.disabled = true;
          var result = await post('/api/auth/organization/cancel-invitation', {
            invitationId: invitation.id
          });
          if (result.ok) {
            await loadInvitations();
            setStatus('Canceled the invitation for ' + invitation.email + '.', 'ok');
            return;
          }
          button.disabled = false;
          failure(result);
        }

        function copyRow(item, email, link) {
          var input = document.createElement('input');
          input.type = 'text';
          input.readOnly = true;
          input.value = link;
          input.setAttribute('aria-label', 'Invitation link for ' + email);
          var button = document.createElement('button');
          button.type = 'button';
          button.className = 'secondary';
          button.textContent = 'Copy';
          button.addEventListener('click', async function () {
            try {
              await navigator.clipboard.writeText(input.value);
              setStatus('Copied the invitation link.', 'ok');
            } catch (error) {
              input.select();
              setStatus('Could not copy. The link is selected: copy it by hand.', 'error');
            }
          });
          item.appendChild(input);
          item.appendChild(button);
        }

        function emailsFrom(text) {
          var seen = {};
          return text
            .split(/[\\s,;]+/)
            .filter(function (value) {
              var key = value.toLowerCase();
              if (!value || seen[key]) return false;
              seen[key] = true;
              return true;
            });
        }

        // One invitation per address, through the same Better Auth call.
        async function inviteOne(email, organizationId) {
          var result = await post('/api/auth/organization/invite-member', {
            email: email,
            role: inviteRole.value,
            organizationId: organizationId
          });
          if (result.ok && result.body && typeof result.body.id === 'string') {
            var link =
              (appOrigin || window.location.origin) + '/accept-invitation?id=' + encodeURIComponent(result.body.id);
            if (result.body.mail === 'sent') return { text: 'Invitation sent to ' + email + '.', link: link };
            var why = result.body.mail === 'failed'
              ? 'The email did not go out. Copy the link and send it yourself.'
              : 'Copy the link and send it yourself.';
            return { text: email + ': ' + why, link: link };
          }
          if (bodyCode(result) === 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION') {
            return { text: email + ' already belongs to this organization.', failed: true };
          }
          return { text: email + ': ' + (bodyMessage(result) || messages.generic), failed: true, result: result };
        }

        inviteForm.addEventListener('submit', async function (event) {
          event.preventDefault();
          var emails = emailsFrom(inviteEmails.value);
          if (emails.length === 0) {
            setStatus('Enter at least one email.', 'error');
            return;
          }
          if (emails.length > inviteLimit) {
            setStatus('Enter at most ' + inviteLimit + ' emails.', 'error');
            return;
          }
          inviteButton.disabled = true;
          clearInviteResults();
          setStatus('Inviting…', '');
          var organizationId = state.organizationId;
          var failed = [];
          var stop;
          for (var index = 0; index < emails.length && !stop; index++) {
            var done = await inviteOne(emails[index], organizationId);
            if (organizationId !== state.organizationId) {
              inviteButton.disabled = false;
              return;
            }
            var item = document.createElement('li');
            item.appendChild(document.createTextNode(done.text));
            if (done.link) copyRow(item, emails[index], done.link);
            if (done.failed) failed.push(emails[index]);
            if (done.result && (isSessionExpiry(done.result) || done.result.status === 429)) stop = done.result;
            inviteItems.appendChild(item);
          }
          inviteButton.disabled = false;
          inviteResult.hidden = inviteItems.children.length === 0;
          await loadInvitations();
          if (stop) {
            if (stop.status === 429) setStatus('Too many invitations. A server allows 50 a day from one IP address.', 'error');
            else failure(stop);
            return;
          }
          // Only failed and unprocessed addresses stay in the box, so a retry never re-invites the others.
          inviteEmails.value = failed.concat(emails.slice(index)).join('\\n');
          setStatus(
            failed.length === 0
              ? 'Invited ' + emails.length + (emails.length === 1 ? ' person.' : ' people.')
              : failed.length + ' of ' + emails.length + ' invitations failed. See the list below.',
            failed.length === 0 ? 'ok' : 'error'
          );
        });`;
