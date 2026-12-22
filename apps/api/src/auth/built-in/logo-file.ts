import { createHash, randomUUID } from 'node:crypto';

export const logoByteLimit = 2 * 1024 * 1024;

export const logoContentTypes = { png: 'image/png', svg: 'image/svg+xml' } as const;

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const svgRoot = /^<svg[\s/>]/u;

/** What may precede the root element: the XML declaration, comments and a doctype. */
const prologueEnd = (text: string) => {
  if (text.startsWith('<?')) {
    return '?>';
  }
  if (text.startsWith('<!--')) {
    return '-->';
  }
  if (!text.startsWith('<!')) {
    return undefined;
  }
  // A doctype's internal subset holds ">" of its own.
  return text.slice(0, text.indexOf('>')).includes('[') ? ']>' : '>';
};

const isSvg = (bytes: Buffer) => {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trimStart();
  } catch {
    return false;
  }
  // A loop, not one regular expression: an upload must not be able to make matching backtrack.
  for (let close = prologueEnd(text); close; close = prologueEnd(text)) {
    const end = text.indexOf(close);
    if (end === -1) {
      return false;
    }
    text = text.slice(end + close.length).trimStart();
  }
  return svgRoot.test(text);
};

/** The type the bytes say they are; the file name and the request's content type are never read. */
export const logoFormat = (bytes: Buffer) => {
  if (bytes.subarray(0, pngSignature.length).equals(pngSignature)) {
    return 'png';
  }
  return isSvg(bytes) ? 'svg' : undefined;
};

const keyPattern =
  /^organization-logos\/(?<organization>[0-9a-f-]{36})\/[0-9a-f-]{36}\/(?<bytes>[1-9]\d{0,6})-(?<sha256>[0-9a-f]{64})\.(?<format>png|svg)$/u;

/** A new key for every upload. It carries what a verified read of the object needs. */
export const logoKey = (organizationId: string, bytes: Buffer, format: 'png' | 'svg') => {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return {
    key: `organization-logos/${organizationId}/${randomUUID()}/${String(bytes.length)}-${sha256}.${format}`,
    bytes: bytes.length,
    sha256,
  };
};

/** The stored object of this organization's key; anything else in the column is no logo. */
export const parseLogoKey = (organizationId: string, key: string | null) => {
  const found = keyPattern.exec(key ?? '')?.groups;
  if (!key || found?.['organization'] !== organizationId) {
    return undefined;
  }
  return {
    key,
    bytes: Number(found['bytes']),
    sha256: found['sha256'] ?? '',
    format: found['format'] === 'png' ? ('png' as const) : ('svg' as const),
  };
};
