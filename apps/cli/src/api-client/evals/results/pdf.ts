import { createHttpClient, readHttpBody } from '@malm/http-client';
import { join } from 'node:path';
import {
  cliVersionHeaders,
  credentialHeaders,
  rejectedApiResponse,
  retryApiRead,
  withFreshKey,
} from '../../client.ts';
import { writeLocalFile } from '../../files/local.ts';
import type { loadAccount } from '../../account.ts';

type Read = { root: string; signal: AbortSignal };

/** The server draws the run's report; a refusal keeps its code, message and hint. */
const readPdfReport = (
  account: Awaited<ReturnType<typeof loadAccount>>,
  { root, signal }: Read,
) => {
  const fetchOnce = async (active: string) => {
    const response = await createHttpClient(account.origin)(`${root}/results?format=pdf`, {
      timeoutMs: null,
      signal,
      headers: {
        ...credentialHeaders(active),
        ...cliVersionHeaders(),
        Accept: 'application/pdf',
      },
    });
    if (response.status !== 200) {
      throw await rejectedApiResponse(
        response.status,
        typeof response.headers['retry-after'] === 'string'
          ? response.headers['retry-after']
          : undefined,
        response.body,
      );
    }
    return await readHttpBody(response.body, 64 * 1024 * 1024);
  };
  return withFreshKey(
    account.key,
    (active) => retryApiRead(() => fetchOnce(active), signal),
    signal,
  );
};

const fileName = 'report.pdf';

/** The `--pdf` part of a download. Load it before anything is written: a refusal leaves no directory. */
export const loadPdfDownload = async (
  wanted: boolean,
  account: Parameters<typeof readPdfReport>[0],
  read: Read,
) => {
  const bytes = wanted ? await readPdfReport(account, read) : null;
  return {
    paths: bytes ? [fileName] : [],
    write: async (output: string) => {
      if (!bytes) {
        return { fields: {}, files: 0, bytes: 0 };
      }
      const path = join(output, fileName);
      await writeLocalFile(path, bytes, true);
      return { fields: { pdf_path: path }, files: 1, bytes: bytes.length };
    },
  };
};
