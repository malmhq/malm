/**
 * Lists everything the Daytona account holds, so a person can confirm nothing
 * is left after a suite run: `node tests/acceptance/sandbox-suite/daytona-holdings.ts`.
 * Reads DAYTONA_API_KEY inside the process; prints sandbox and volume ids and
 * states only, never the key. Deletes nothing.
 */
import { listAllSandboxes, listAllVolumes } from './daytona.ts';

const apiKey = process.env['DAYTONA_API_KEY'];
if (apiKey === undefined || apiKey === '') {
  console.error('Set DAYTONA_API_KEY to list what the account holds.');
  process.exit(2);
}
const [sandboxes, volumes] = await Promise.all([listAllSandboxes(apiKey), listAllVolumes(apiKey)]);
for (const sandbox of sandboxes) {
  console.log(
    `sandbox ${sandbox.id} ${sandbox.state} ${sandbox.labels['harbor.session_id'] ?? '-'}`,
  );
}
for (const volume of volumes) {
  console.log(`volume ${volume.id} ${volume.state} ${volume.name}`);
}
console.log(`${String(sandboxes.length)} sandboxes, ${String(volumes.length)} volumes`);
