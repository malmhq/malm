/**
 * The pending invitations, invite form and Cancel button of the members page. It runs in the same
 * script block right after `membersScript`: those functions and `state` are
 * shared, and the page's first request resolves only after these lines ran.
 */
export const inviteScript = `        var inviteWrap = document.getElementById('invite-wrap');
        var inviteForm = document.getElementById('invite-form');
        var inviteEmail = document.getElementById('invite-email');
        var inviteRole = document.getElementById('invite-role');
        var inviteButton = document.getElementById('invite-button');
        var inviteResult = document.getElementById('invite-result');
        var inviteLink = document.getElementById('invite-link');
        var inviteCopy = document.getElementById('invite-copy');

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
            '/api/auth/organization/list-invitations?organizationId=' +
              encodeURIComponent(state.organizationId)
          );
          if (!result.ok || !Array.isArray(result.body)) {
            invitationItems.replaceChildren();
            invitationsError.textContent =
              'Could not load pending invitations. Reload the page to try again.';
            invitationsWrap.hidden = false;
            return;
          }
          renderInvitations(
            result.body.filter(function (invitation) {
              return (
                invitation.status === 'pending' &&
                new Date(invitation.expiresAt).getTime() > Date.now()
              );
            })
          );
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

        inviteForm.addEventListener('submit', async function (event) {
          event.preventDefault();
          inviteButton.disabled = true;
          inviteResult.hidden = true;
          inviteLink.value = '';
          setStatus('Creating…', '');
          var email = inviteEmail.value.trim();
          var organizationId = state.organizationId;
          var result = await post('/api/auth/organization/invite-member', {
            email: email,
            role: inviteRole.value,
            organizationId: organizationId
          });
          inviteButton.disabled = false;
          if (organizationId !== state.organizationId) return;
          if (result.ok && result.body && typeof result.body.id === 'string') {
            inviteLink.value =
              window.location.origin + '/accept-invitation?id=' + encodeURIComponent(result.body.id);
            inviteResult.hidden = false;
            inviteEmail.value = '';
            await loadInvitations();
            setStatus('Created an invitation link for ' + email + '.', 'ok');
            inviteLink.focus();
            return;
          }
          if (bodyCode(result) === 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION') {
            setStatus(email + ' already belongs to this organization.', 'error');
            return;
          }
          failure(result);
        });

        inviteCopy.addEventListener('click', async function () {
          try {
            await navigator.clipboard.writeText(inviteLink.value);
            setStatus('Copied the invitation link.', 'ok');
          } catch (error) {
            inviteLink.select();
            setStatus('Could not copy. The link is selected: copy it by hand.', 'error');
          }
        });`;
