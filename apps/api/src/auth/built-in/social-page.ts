import type { HtmlPage } from './page-shell.ts';
import type { socialProviderNames } from './social.ts';

/** What the built-in pages know about Google and GitHub sign-in; none means every page is as before. */
export type PageSocial = {
  providers: ReturnType<typeof socialProviderNames>;
  signUpOpen: boolean;
};

const buttonLabels = { google: 'Continue with Google', github: 'Continue with GitHub' } as const;

const withData = (page: HtmlPage, social: PageSocial): unknown => ({
  ...(typeof page.data === 'object' && page.data !== null ? page.data : {}),
  social,
});

/**
 * The provider buttons, for a page that signs people in. `returnTo` is a script
 * expression for where the person goes after sign-in; Better Auth refuses any
 * address outside this server's own origin. The buttons show only while signed out.
 */
export const withSocialSignIn = (
  page: HtmlPage,
  social: PageSocial | undefined,
  returnTo: string,
): HtmlPage => {
  if (!social || social.providers.length === 0) {
    return page;
  }
  const buttons = social.providers
    .map(
      (name) =>
        `          <button type="button" id="social-${name}" class="secondary" data-provider="${name}">${buttonLabels[name]}</button>`,
    )
    .join('\n');
  return {
    ...page,
    body: `${page.body}

      <section id="social-section" aria-labelledby="social-heading" hidden>
        <h2 id="social-heading">Or sign in with a provider</h2>
        <div class="actions">
${buttons}
        </div>
      </section>`,
    script: `${page.script}

        var socialSection = document.getElementById('social-section');
        var socialMessages = {
          SIGN_UP_CLOSED: 'Sign-up is closed on this server. Ask an organization admin for an invitation.',
          PROVIDER_EMAIL_NOT_VERIFIED: 'Your provider has not verified this email address. Verify it there and try again.',
          ACCOUNT_NOT_LINKED: 'This email already has a Malm account that your provider cannot open. Sign in with your password, or verify the email with your provider and try again.'
        };

        function socialCurrentPage() {
          var query = new URLSearchParams(window.location.search);
          query.delete('error');
          query.delete('error_description');
          var text = query.toString();
          return window.location.pathname + (text ? '?' + text : '');
        }

        async function socialStart(provider, button) {
          button.disabled = true;
          setStatus('Opening ' + provider + '…', '');
          var result = await post('/api/auth/sign-in/social', {
            provider: provider,
            callbackURL: ${returnTo},
            errorCallbackURL: socialCurrentPage()
          });
          if (result.ok && result.body && typeof result.body.url === 'string') {
            window.location.assign(result.body.url);
            return;
          }
          button.disabled = false;
          setStatus(
            result.status === 429
              ? 'Too many attempts. Wait a few minutes, then try again.'
              : 'Could not start sign-in with ' + provider + '. Reload the page and try again.',
            'error'
          );
        }

        document.querySelectorAll('[data-provider]').forEach(function (button) {
          button.addEventListener('click', function () {
            socialStart(button.getAttribute('data-provider'), button);
          });
        });

        (async function socialBegin() {
          var session = await request('/api/auth/get-session');
          socialSection.hidden = Boolean(session.status === 200 && session.body && session.body.user);
          var failure = new URLSearchParams(window.location.search).get('error');
          if (failure) {
            setStatus(
              socialMessages[failure.toUpperCase()] || 'Sign-in with that provider failed. Try again.',
              'error'
            );
          }
        })();`,
    data: withData(page, social),
  };
};

/**
 * The create-your-organization form for a signed-in person with no organization.
 * The page calls `offerOrganization(show, onCreated)` instead of its "No
 * organization yet" text; it answers false when sign-up is closed or the
 * person's email is unverified, which the server refuses to create for.
 */
export const withOrganizationForm = (page: HtmlPage, social: PageSocial | undefined): HtmlPage => {
  if (!social || social.providers.length === 0 || !social.signUpOpen) {
    return page;
  }
  return {
    ...page,
    body: `${page.body}

      <section id="create-organization-section" aria-labelledby="create-organization-heading" hidden>
        <h2 id="create-organization-heading" tabindex="-1">Create your organization</h2>
        <p>You are not a member of any organization yet. Name the one you want to create.</p>
        <form id="create-organization-form" method="post">
          <label for="organization-name">Organization name</label>
          <input id="organization-name" name="name" type="text" maxlength="120" autocomplete="organization" required />
          <button type="submit" id="create-organization-button">Create organization</button>
        </form>
      </section>`,
    script: `${page.script}

        var createOrganizationSection = document.getElementById('create-organization-section');
        var createOrganizationForm = document.getElementById('create-organization-form');
        var createOrganizationButton = document.getElementById('create-organization-button');
        var organizationNameInput = document.getElementById('organization-name');
        var organizationCreated = function () {};

        function offerOrganization(showSection, onCreated) {
          if (!state.user || state.user.emailVerified !== true) return false;
          showSection(createOrganizationSection);
          createOrganizationSection.hidden = false;
          organizationCreated = onCreated;
          setStatus('', '');
          document.getElementById('create-organization-heading').focus();
          return true;
        }

        createOrganizationForm.addEventListener('submit', async function (event) {
          event.preventDefault();
          createOrganizationButton.disabled = true;
          setStatus('Creating…', '');
          var result = await post('/api/auth/malm/organization/create', {
            name: organizationNameInput.value.trim()
          });
          createOrganizationButton.disabled = false;
          if (result.ok) {
            createOrganizationSection.hidden = true;
            organizationCreated();
            return;
          }
          setStatus(
            result.status === 429
              ? 'Too many attempts. Wait a few minutes, then try again.'
              : bodyMessage(result) || 'Something went wrong. Reload the page and try again.',
            'error'
          );
        });`,
  };
};
