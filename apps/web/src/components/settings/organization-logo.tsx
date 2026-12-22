import { MalmLogo } from '@malmhq/design-system';

/** Where the organization's uploaded logo is read; the key in the query makes a new upload a new address. */
export const organizationLogoUrl = (
  apiAddress: string,
  organizationId: string,
  logo: string | undefined,
) =>
  logo === undefined
    ? undefined
    : `${apiAddress}/v1/orgs/${organizationId}/logo?v=${encodeURIComponent(logo)}`;

/** The uploaded logo, or the Malm mark, at the size the logo tiles and the navigation draw it. */
export const OrganizationLogo = ({ url }: { url: string | undefined }) =>
  url === undefined ? (
    <MalmLogo variant="symbol" size={24} />
  ) : (
    // Only ever an image, so an SVG cannot run script. The read needs the session cookie.
    <img
      src={url}
      alt=""
      width={24}
      height={24}
      crossOrigin="use-credentials"
      className="size-6 object-contain"
    />
  );
