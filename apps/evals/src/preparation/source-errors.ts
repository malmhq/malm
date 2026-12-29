import { failure, publicRelease, retrySetup } from './failure.ts';

export const sourceErrors = {
  executableHostUnreachable: () =>
    failure(
      'PREPARE_DOWNLOAD_UNREACHABLE',
      'Could not reach the executable release host. Check the public HTTPS URL, network connection and certificate trust, then retry setup.',
      publicRelease,
    ),
  downloadRedirectMissing: () =>
    failure(
      'PREPARE_DOWNLOAD_REDIRECT_MISSING',
      'The executable download redirected without a destination.',
      publicRelease,
    ),
  downloadUrlInsecure: () =>
    failure(
      'PREPARE_DOWNLOAD_URL_INSECURE',
      'Executable downloads require HTTPS URLs without embedded credentials.',
      publicRelease,
    ),
  downloadHttpStatus: (status: number) =>
    failure(
      'PREPARE_DOWNLOAD_HTTP_STATUS',
      `Executable download returned HTTP ${String(status)}. Check the public release URL and retry setup.`,
      publicRelease,
    ),
  downloadTooManyRedirects: () =>
    failure(
      'PREPARE_DOWNLOAD_TOO_MANY_REDIRECTS',
      'Executable download exceeded five redirects. Use a direct HTTPS release-asset URL.',
      publicRelease,
    ),
  localExecutableUnreadable: () =>
    failure(
      'PREPARE_LOCAL_EXECUTABLE_UNREADABLE',
      'The local executable cannot be read. Check source.path relative to eval.json and file permissions, then retry setup.',
      retrySetup,
    ),
  checksumMismatch: () =>
    failure(
      'PREPARE_CHECKSUM_MISMATCH',
      'Downloaded executable SHA-256 does not match source.sha256. Nothing was installed. Verify the release URL and checksum from the publisher; do not replace the checksum merely to bypass this check.',
      'Verify the release URL and the publisher checksum, then retry setup.',
    ),
  storageInsideProject: () =>
    failure(
      'PREPARE_STORAGE_INSIDE_PROJECT',
      'Preparation storage must be outside the source project. Move the project or MALM_HOME so snapshotting cannot include its own output.',
      'Move the project or MALM_HOME, then retry setup.',
    ),
  includeSelectsExcluded: (path: string) =>
    failure(
      'PREPARE_INCLUDE_EXCLUDED_PATH',
      `source.include selects excluded path ${path}. Credentials, dependencies and generated storage must not enter the build. Select source files instead.`,
      'Select source files in source.include, then retry setup.',
    ),
  projectPathUnreadable: (part: string, project: string) =>
    failure(
      'PREPARE_PROJECT_PATH_UNREADABLE',
      `Selected project path ${part} cannot be read under ${project}. Correct source.include or file permissions and retry setup.`,
      retrySetup,
    ),
  projectPathSymlink: (part: string) =>
    failure(
      'PREPARE_PROJECT_SYMLINK',
      `Project path ${part} is a symlink. Include real files/directories inside the project; symlinks are not followed or copied.`,
      'Include real files instead of symlinks, then retry setup.',
    ),
  projectFileLfs: (path: string) =>
    failure(
      'PREPARE_PROJECT_LFS_POINTER',
      `Project file ${path} is a Git LFS pointer. LFS downloads are not supported; commit the actual file to the repository.`,
      'Commit the actual file instead of an LFS pointer, then retry setup.',
    ),
  projectInputNotFile: (path: string) =>
    failure(
      'PREPARE_PROJECT_NOT_REGULAR_FILE',
      `Project input ${path} is not a regular file. Include only source files and directories.`,
      'Include only source files and directories, then retry setup.',
    ),
  includePathInvalid: (path: string) =>
    failure(
      'PREPARE_INCLUDE_PATH_INVALID',
      `Invalid include path ${JSON.stringify(path)}. Use relative file/directory names inside the project.`,
      'Use relative names inside the project in source.include, then retry setup.',
    ),
  projectDirectoryUnreadable: (root: string) =>
    failure(
      'PREPARE_PROJECT_DIRECTORY_UNREADABLE',
      `Project directory ${root} cannot be read. Check source.path relative to eval.json and directory permissions, then retry setup.`,
      retrySetup,
    ),
  includeSelectedNothing: () =>
    failure(
      'PREPARE_INCLUDE_EMPTY',
      'source.include selected no usable files. Include the project manifest and source files, then retry setup.',
      'Include the project manifest and source files, then retry setup.',
    ),
  gitRevisionNotCommit: () =>
    failure(
      'PREPARE_GIT_REVISION_INVALID',
      'The Git source revision must be a full commit ID.',
      'Set source.revision to a full commit ID, then retry setup.',
    ),
  gitCheckoutMismatch: () =>
    failure(
      'PREPARE_GIT_CHECKOUT_MISMATCH',
      'The Git source checkout does not match the pinned revision.',
      'Use the exact public commit ID, then retry setup.',
    ),
  gitSubmodules: () =>
    failure(
      'PREPARE_GIT_SUBMODULES',
      'Git submodules are unsupported. Use a self-contained repository.',
      'Use a self-contained repository, then retry setup.',
    ),
  gitDirectoryNotDirectory: () =>
    failure(
      'PREPARE_GIT_DIRECTORY_INVALID',
      'The Git source directory must select an actual directory.',
      'Set source.directory to a real directory in the repository, then retry setup.',
    ),
  marketplacePathSymlink: (path: string) =>
    failure(
      'PREPARE_MARKETPLACE_SYMLINK',
      `Marketplace path ${path} is a symlink. Commit real files instead.`,
      'Commit real files instead of symlinks, then retry setup.',
    ),
  marketplacePluginNotFolder: (plugin: string) =>
    failure(
      'PREPARE_MARKETPLACE_PLUGIN_PATH',
      `Marketplace plugin ${plugin} must be a folder inside the marketplace repository.`,
      'Point the marketplace entry at a folder in the repository, then retry setup.',
    ),
  marketplacePluginNotUnique: (plugin: string) =>
    failure(
      'PREPARE_MARKETPLACE_PLUGIN_COUNT',
      `The marketplace must list plugin ${plugin} exactly once.`,
      'List the plugin exactly once in the marketplace, then retry setup.',
    ),
  marketplacePluginExternal: (plugin: string) =>
    failure(
      'PREPARE_MARKETPLACE_PLUGIN_EXTERNAL',
      `Marketplace plugin ${plugin} loads from outside the marketplace repository. Use source.kind git-repository with that repository's commit, or npm.`,
      "Use source.kind git-repository with that repository's commit, or npm.",
    ),
  marketplaceVersionMismatch: (plugin: string, listed: string | undefined, version: string) =>
    failure(
      'PREPARE_MARKETPLACE_VERSION_MISMATCH',
      `Marketplace plugin ${plugin} is version ${listed ?? 'unversioned'} at this commit, not ${version}. Pin the marketplace commit that publishes ${version}.`,
      `Pin the marketplace commit that publishes ${version}.`,
    ),
  gitFetchedRevisionMismatch: () =>
    failure(
      'PREPARE_GIT_FETCH_MISMATCH',
      'Fetched Git commit does not match source.revision. No candidate was prepared. Use the exact public commit ID and retry setup.',
      'Use the exact public commit ID, then retry setup.',
    ),
  gitCheckoutOutside: (path: string) =>
    failure(
      'PREPARE_GIT_CHECKOUT_PATH',
      `The fetched checkout lists ${path}, which is outside the repository.`,
      'Use a repository that lists only paths inside itself, then retry setup.',
    ),
  executableRedirectLimit: () =>
    failure(
      'PREPARE_HOSTED_DOWNLOAD_REDIRECTS',
      'Executable redirect limit exceeded.',
      publicRelease,
    ),
  hostedDownloadFailed: () =>
    failure(
      'PREPARE_HOSTED_DOWNLOAD_FAILED',
      'Hosted executable download failed; preserve preparation evidence.',
      'Preserve the preparation evidence and check the release URL, then retry setup.',
    ),
  executableResponseRefused: () =>
    failure('PREPARE_RESPONSE_REFUSED', 'Executable response is not permitted.', publicRelease),
  executableTooLarge: () =>
    failure(
      'PREPARE_EXECUTABLE_TOO_LARGE',
      'Executable exceeds its byte limit.',
      'Use a smaller executable, then retry setup.',
    ),
  executableBytesInvalid: () =>
    failure(
      'PREPARE_RESPONSE_BYTES_INVALID',
      'Executable response bytes are invalid.',
      'Retry setup; if it persists check the release host.',
    ),
  executableIncomplete: () =>
    failure(
      'PREPARE_RESPONSE_INCOMPLETE',
      'Executable response is incomplete.',
      'Retry setup; if it persists check the release host.',
    ),
  executableRedirectMissing: () =>
    failure(
      'PREPARE_REDIRECT_MISSING',
      'Executable redirect destination is missing.',
      publicRelease,
    ),
  notElf: () =>
    failure(
      'PREPARE_EXECUTABLE_NOT_ELF',
      'Expected a raw 64-bit Linux ELF executable. Supply the extracted Linux binary, not a ZIP/tar archive, script, macOS executable or Windows .exe.',
      'Supply the extracted Linux binary, then retry setup.',
    ),
  elfArchitecture: (platform: string) =>
    failure(
      'PREPARE_EXECUTABLE_ARCHITECTURE',
      `Executable architecture does not match ${platform}. Download or build the Linux binary for this architecture, then retry setup.`,
      retrySetup,
    ),
  elfHeaderInvalid: () =>
    failure(
      'PREPARE_ELF_HEADER_INVALID',
      'The ELF program header is truncated or invalid. Supply a complete executable.',
      'Supply a complete executable, then retry setup.',
    ),
  elfLoaderInvalid: () =>
    failure(
      'PREPARE_ELF_LOADER_INVALID',
      'The ELF loader path is truncated or invalid. Supply a complete executable.',
      'Supply a complete executable, then retry setup.',
    ),
  elfLoaderUnsupported: (interpreter: string, supportedLoader: string) =>
    failure(
      'PREPARE_ELF_LOADER_UNSUPPORTED',
      `This executable requires loader ${JSON.stringify(interpreter)}. The evaluation runtime supports ${supportedLoader}. Supply a glibc-compatible or statically linked Linux binary; custom loaders such as dynamic musl are not supported yet.`,
      'Supply a glibc-compatible or statically linked Linux binary, then retry setup.',
    ),
  npmDownloadFailed: (name: string, version: string, cause: string) =>
    failure(
      'PREPARE_NPM_DOWNLOAD_FAILED',
      `Could not download public npm package ${name}@${version}. Cause: ${cause} Check the package name, exact published version and network access, then retry setup. Private registries are not supported by this source handler.`,
      'Check the package name, exact version and network access, then retry setup.',
    ),
  npmPackInvalid: () =>
    failure(
      'PREPARE_NPM_PACK_INVALID',
      'npm pack did not return one valid archive filename. Check the installed npm version and retry setup. No candidate was prepared.',
      'Check the installed npm version, then retry setup.',
    ),
};
