import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The CLI installs the Malm Skills into the home folder at its first command; tests must never reach the real one.
process.env['HOME'] = process.env['USERPROFILE'] = mkdtempSync(join(tmpdir(), 'malm-test-home-'));
