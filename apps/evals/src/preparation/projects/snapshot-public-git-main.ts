import { writeFile } from 'node:fs/promises';
import { snapshotProject } from './snapshot-project.ts';
import { selectPublicGitProject } from './snapshot-public-git.ts';

// Its own entry: the preparation bundle imports snapshot-public-git.ts and must not run this.
// `marketplace <revision> <plugin> <version>` or `directory <revision> <directory> [include...]`.
const [, , mode, revision = '', selector = '', ...include] = process.argv;
const project = await selectPublicGitProject('/source', revision, {
  marketplace: mode === 'marketplace',
  selector,
  version: include[0] ?? '',
});
const { sha256 } = await snapshotProject(
  project,
  mode === 'marketplace' || !include.length ? undefined : include,
  '/selected',
);
await writeFile('/project-sha256', sha256 + '\n', { flag: 'wx' });
