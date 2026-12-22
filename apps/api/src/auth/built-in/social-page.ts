import type { HtmlPage } from './page-shell.ts';
import type { socialProviderNames } from './social.ts';

/** What the built-in pages know about Google and GitHub sign-in; none means every page is as before. */
export type PageSocial = {
  providers: ReturnType<typeof socialProviderNames>;
};

/**
 * The create-your-organization form for a signed-in person with no organization.
 * The page calls `offerOrganization(show, onCreated)` instead of its "No
 * organization yet" text; it answers false when the
 * person's email is unverified, which the server refuses to create for.
 */
export const withOrganizationForm = (page: HtmlPage, social: PageSocial | undefined): HtmlPage => {
  if (!social || social.providers.length === 0) {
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
