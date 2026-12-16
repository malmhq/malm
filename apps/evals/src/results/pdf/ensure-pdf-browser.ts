import { EvaluationError } from '../../execution/errors.ts';
import { resultsErrors } from '../errors.ts';
import { access, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  Browser,
  computeExecutablePath,
  detectBrowserPlatform,
  install,
} from '@puppeteer/browsers';
import { PUPPETEER_REVISIONS } from 'puppeteer-core/internal/revisions.js';

const browser = Browser.CHROMEHEADLESSSHELL;
const buildId = PUPPETEER_REVISIONS['chrome-headless-shell'];

/** Reuse one pinned browser under Malm storage, downloading it only when absent. */
export const ensurePdfBrowser = async (): Promise<string> => {
  const platform = detectBrowserPlatform();
  if (!platform) {
    throw new EvaluationError(resultsErrors.pdfPlatformUnsupported());
  }

  const cacheDir = join(
    process.env['MALM_HOME'] ?? join(homedir(), '.malm'),
    'cache',
    'pdf-browser',
  );
  await mkdir(cacheDir, { recursive: true, mode: 0o700 });
  const executablePath = computeExecutablePath({ cacheDir, browser, buildId, platform });
  try {
    await access(executablePath);
    return executablePath;
  } catch {
    const installed = await install({ cacheDir, browser, buildId, platform });
    return installed.executablePath;
  }
};
