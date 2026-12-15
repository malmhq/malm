/** The accept-invitation page script: it only writes text, never markup. */
export const acceptInvitationScript = `        var invitationId = new URLSearchParams(window.location.search).get('id');
        var state = { user: null };
        var invitationSection = document.getElementById('invitation-section');
        var signedOutSection = document.getElementById('signed-out-section');
        var wrongAccountSection = document.getElementById('wrong-account-section');
        var alreadyMemberSection = document.getElementById('already-member-section');
        var invalidSection = document.getElementById('invalid-section');
        var invalidMembersLink = document.getElementById('invalid-members-link');
        var doneSection = document.getElementById('done-section');
        var invitationHeading = document.getElementById('invitation-heading');
        var invitationOrganization = document.getElementById('invitation-organization');
        var invitationRole = document.getElementById('invitation-role');
        var invitationInviter = document.getElementById('invitation-inviter');
        var invitationEmail = document.getElementById('invitation-email');
        var acceptButton = document.getElementById('accept-button');
        var declineButton = document.getElementById('decline-button');
        var signInForm = document.getElementById('sign-in-form');
        var signInButton = document.getElementById('sign-in-button');
        var emailInput = document.getElementById('email');
        var passwordInput = document.getElementById('password');
        var signUpForm = document.getElementById('sign-up-form');
        var signUpButton = document.getElementById('sign-up-button');
        var signUpNameInput = document.getElementById('sign-up-name');
        var signUpPasswordInput = document.getElementById('sign-up-password');
        var wrongAccountEmail = document.getElementById('wrong-account-email');
        var wrongAccountSignOut = document.getElementById('wrong-account-sign-out');
        var alreadyMemberOrganization = document.getElementById('already-member-organization');
        var wrongAccountHeading = document.getElementById('wrong-account-heading');
        var alreadyMemberHeading = document.getElementById('already-member-heading');
        var invalidHeading = document.getElementById('invalid-heading');
        var doneHeading = document.getElementById('done-heading');
        var messages = {
          rateLimited: 'Too many attempts. Wait a few minutes, then try again.',
          sessionExpired: 'Your session expired. Sign in again.',
          wrongAccount:
            'This invitation belongs to another account. Sign out and sign in with the invited email address.',
          invalid:
            'This invitation has expired or was cancelled. Ask your organization admin for a new invitation.',
          generic: 'Something went wrong. Reload the page and try again.'
        };

        function sections() {
          return [
            invitationSection,
            signedOutSection,
            wrongAccountSection,
            alreadyMemberSection,
            invalidSection,
            doneSection
          ];
        }

        function show(section) {
          sections().forEach(function (item) {
            item.hidden = item !== section;
          });
          var heading =
            section === invitationSection
              ? invitationHeading
              : section === wrongAccountSection
                ? wrongAccountHeading
                : section === alreadyMemberSection
                  ? alreadyMemberHeading
                  : section === invalidSection
                    ? invalidHeading
                    : section === doneSection
                      ? doneHeading
                      : undefined;
          if (heading) heading.focus();
          if (section === signedOutSection) emailInput.focus();
        }

        function roleLabel(role) {
          return String(role || '')
            .split(',')
            .map(function (part) { return part.trim(); })
            .filter(Boolean)
            .join(', ');
        }

        function invalidate(message) {
          setStatus(message, 'error');
          show(invalidSection);
        }

        function showWrongAccount(user) {
          wrongAccountEmail.textContent = user && user.email ? user.email : 'another account';
          setStatus('', '');
          show(wrongAccountSection);
        }

        function wrongRecipient(result) {
          var code = bodyCode(result);
          return (
            code === 'YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION' ||
            code === 'EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION' ||
            code === 'EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION'
          );
        }

        function failure(result, user) {
          if (result.status === 401) {
            setStatus(messages.sessionExpired, 'error');
            show(signedOutSection);
            return;
          }
          if (result.status === 429) {
            setStatus(messages.rateLimited, 'error');
            return;
          }
          if (wrongRecipient(result)) {
            showWrongAccount(user || state.user);
            return;
          }
          if (bodyCode(result) === 'INVITATION_NOT_FOUND') {
            invalidate(messages.invalid);
            // An accepted invitation is no longer found; point a member at their organization.
            if (user || state.user) {
              request('/api/auth/organization/list').then(function (memberships) {
                invalidMembersLink.hidden = !(
                  memberships.ok && Array.isArray(memberships.body) && memberships.body.length > 0
                );
              });
            }
            return;
          }
          if (bodyCode(result) === 'INVALID_ORIGIN') {
            setStatus('Your browser blocked the request. Reload the page and try again.', 'error');
            return;
          }
          setStatus(bodyMessage(result) || messages.generic, 'error');
        }

        async function loadInvitation(user) {
          state.user = user;
          setStatus('Checking your invitation…', '');
          var result = await request(
            '/api/auth/organization/get-invitation?id=' + encodeURIComponent(invitationId)
          );
          if (!result.ok) {
            failure(result, user);
            return;
          }
          var invitation = result.body;
          invitationOrganization.textContent = invitation.organizationName;
          invitationRole.textContent = roleLabel(invitation.role);
          invitationInviter.textContent = invitation.inviterEmail;
          invitationEmail.textContent = invitation.email;
          var memberships = await request('/api/auth/organization/list');
          if (
            memberships.ok &&
            Array.isArray(memberships.body) &&
            memberships.body.some(function (organization) {
              return organization.id === invitation.organizationId;
            })
          ) {
            alreadyMemberOrganization.textContent = invitation.organizationName;
            setStatus('', 'ok');
            show(alreadyMemberSection);
            return;
          }
          setStatus('', '');
          show(invitationSection);
        }

        async function begin() {
          if (!invitationId || !/^[A-Za-z0-9_-]{8,128}$/.test(invitationId)) {
            invalidate('This invitation link is incomplete. Ask your organization admin for a new invitation.');
            return;
          }
          setStatus('Checking your session…', '');
          var result = await request('/api/auth/get-session');
          if (result.status === 200 && result.body && result.body.user) {
            await loadInvitation(result.body.user);
            return;
          }
          setStatus('', '');
          show(signedOutSection);
        }

        async function signIn(email, password) {
          setStatus('Signing in…', '');
          var result = await post('/api/auth/sign-in/email', { email: email, password: password });
          if (result.ok && result.body && result.body.user) {
            await loadInvitation(result.body.user);
            return;
          }
          if (result.status === 423) {
            setStatus(bodyMessage(result) || 'Too many failed sign-in attempts. Wait and try again.', 'error');
            return;
          }
          if (result.status === 429) {
            setStatus(messages.rateLimited, 'error');
            return;
          }
          if (result.status === 401) {
            setStatus(
              'That email and password did not match. If you do not have an account, create one with the invited email.',
              'error'
            );
            return;
          }
          setStatus(bodyMessage(result) || messages.generic, 'error');
        }

        signInForm.addEventListener('submit', async function (event) {
          event.preventDefault();
          signInButton.disabled = true;
          await signIn(emailInput.value.trim(), passwordInput.value);
          signInButton.disabled = false;
          passwordInput.value = '';
        });

        signUpForm.addEventListener('submit', async function (event) {
          event.preventDefault();
          var newPassword = signUpPasswordInput.value;
          if (newPassword.length < 8) {
            setStatus('Use at least 8 characters.', 'error');
            signUpPasswordInput.focus();
            return;
          }
          signUpButton.disabled = true;
          setStatus('Creating your account…', '');
          var result = await post('/api/auth/invitation/register', {
            invitationId: invitationId,
            name: signUpNameInput.value.trim(),
            password: newPassword
          });
          signUpButton.disabled = false;
          signUpPasswordInput.value = '';
          if (result.ok && result.body && result.body.user) {
            window.location.assign('/members');
            return;
          }
          if (bodyCode(result) === 'ACCOUNT_ALREADY_EXISTS') {
            setStatus('An account already exists for this email. Sign in instead.', 'error');
            return;
          }
          if (bodyCode(result) === 'INVITATION_NOT_FOUND' || bodyCode(result) === 'ORGANIZATION_NOT_FOUND') {
            invalidate(messages.invalid);
            return;
          }
          if (result.status === 429) {
            setStatus(messages.rateLimited, 'error');
            return;
          }
          setStatus(bodyMessage(result) || messages.generic, 'error');
        });

        acceptButton.addEventListener('click', async function () {
          acceptButton.disabled = true;
          declineButton.disabled = true;
          setStatus('Accepting…', '');
          var result = await post('/api/auth/organization/accept-invitation', {
            invitationId: invitationId
          });
          acceptButton.disabled = false;
          declineButton.disabled = false;
          if (result.ok) {
            window.location.assign('/members');
            return;
          }
          failure(result);
        });

        declineButton.addEventListener('click', async function () {
          acceptButton.disabled = true;
          declineButton.disabled = true;
          setStatus('Declining…', '');
          var result = await post('/api/auth/organization/reject-invitation', {
            invitationId: invitationId
          });
          acceptButton.disabled = false;
          declineButton.disabled = false;
          if (result.ok) {
            setStatus('', 'ok');
            show(doneSection);
            return;
          }
          failure(result);
        });

        wrongAccountSignOut.addEventListener('click', async function () {
          wrongAccountSignOut.disabled = true;
          setStatus('Signing out…', '');
          var result = await post('/api/auth/sign-out', {});
          wrongAccountSignOut.disabled = false;
          if (!result.ok) {
            setStatus(messages.generic, 'error');
            return;
          }
          state.user = null;
          setStatus('Signed out. Sign in with the invited email address.', 'ok');
          show(signedOutSection);
        });

        begin();`;
