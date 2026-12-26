import type { Command } from 'commander';
import { adminPasswordPath, writeAdminPassword } from './api-key-file.ts';
import { printProgress, printResult, type OutputMode } from '../presentation.ts';
import { composeLogService, serverLogs } from './compose/logs.ts';
import { composeReset } from './compose/reset.ts';
import { composeStatus } from './compose/status.ts';
import { composeStatusView } from './compose/status-output.ts';
import { serverUp } from './compose/up.ts';
import { serverDown } from './compose/down.ts';

/** Server phases take minutes; a --json run still gets one plain line per phase on stderr. */
export const serverProgress = (mode: OutputMode, message: string): void => {
  if (mode === 'json') {
    process.stderr.write(`${message}\n`);
  } else {
    printProgress(mode, message);
  }
};

/**
 * The password goes to a user-only file and is never printed: an agent may be at the
 * terminal. Only the file's path is shown.
 */
export const printAdminPassword = async <
  T extends { admin: { email: string; password: string } | null; next: string[] },
>(
  result: T,
): Promise<Omit<T, 'admin'> & { admin: { email: string } | null }> => {
  if (!result.admin) {
    return { ...result, admin: null };
  }
  await writeAdminPassword(result.admin.password);
  return {
    ...result,
    admin: { email: result.admin.email },
    next: [
      `The admin password for ${result.admin.email} is in ${adminPasswordPath()} (mode 0600). The user reads it for the web UI; an agent must not.`,
      ...result.next,
    ],
  };
};

const imagesKeptNote =
  'The Docker images malm server up pulled stay on disk and can take several GB. Run malm server down --remove-images to delete them.';

type UpOptions = {
  source?: string;
  port?: string;
  publicOrigin?: string;
  publishAddress?: string;
};

const registerUp = (server: Command, mode: () => OutputMode, packageRoot: string): void => {
  const up = server
    .command('up')
    .description('Start Malm’s services on Docker Compose and expose the API on 127.0.0.1')
    .addHelpText(
      'after',
      '\nNext: add the model key with `malm secrets add <provider> --use model --from-env <VARIABLE>`.',
    )
    .option('--source <directory>', 'Malm source checkout to build images from')
    .option(
      '--port <port>',
      'Loopback API port, 1024 to 65535. Without it, an existing server keeps its port; a running server cannot change port',
      '3100',
    )
    .option(
      '--public-origin <origin>',
      'HTTPS address people reach the server at, through your own proxy. Sign-in pages, invite links and device login use it. It is kept; pass http://127.0.0.1:<port> to drop it',
    )
    .option(
      '--publish-address <ipv4>',
      'Also publish the API port on this network interface (0.0.0.0 for all), for a proxy on another machine or a private network. Loopback only without it. It is kept; pass 127.0.0.1 to drop it',
    )
    .action(async (raw: UpOptions) => {
      const selectedMode = mode();
      const result = await serverUp(
        {
          ...raw,
          // The default is not a request: an existing server keeps the port it recorded.
          portExplicit: up.getOptionValueSource('port') === 'cli',
        },
        {
          packageRoot,
          progress: (message) => {
            serverProgress(selectedMode, message);
          },
          log: (message) => {
            serverProgress(selectedMode, message);
          },
        },
      );
      const shown = await printAdminPassword(result);
      printResult(shown, selectedMode, {
        title: 'Local Malm server is running',
        fields: [
          ['API', result.origin],
          ...(result.public_origin ? [['Public address', result.public_origin] as const] : []),
          ...(result.publish_address
            ? [['Also published on', result.publish_address] as const]
            : []),
          ['Runtime', 'Docker Compose'],
          ['Compose', result.directory],
          ['Profile', result.profile],
        ],
        next: [...shown.next, ...result.warnings].join('\n'),
        ...(result.warnings.length ? { tone: 'warning' as const } : {}),
      });
    });
};

const downNext = (result: {
  removed: boolean;
  warnings: string[];
  fallback: string;
  imagesKept: boolean;
}): string => {
  const lines = result.warnings.length > 0 ? [result.warnings.join('\n')] : [];
  if (result.removed) {
    lines.push('Run malm server up to create a local Malm server again.');
  }
  if (result.imagesKept) {
    lines.push(result.fallback);
  }
  return lines.length > 0 ? lines.join('\n') : result.fallback;
};

const imagesField = (images: { removed: number; bytes: number }): readonly [string, string] => [
  'Images',
  `${String(images.removed)} removed, ${(images.bytes / 1e9).toFixed(1)} GB freed`,
];

const composeDownFields = (
  result: Extract<Awaited<ReturnType<typeof serverDown>>, { runtime: 'compose' }>,
): Array<readonly [string, string]> => [
  ['Runtime', 'Docker Compose'],
  ['Compose', result.directory],
  ['Profile', result.profile_removed ? 'removed' : 'not present'],
  ...(result.images ? [imagesField(result.images)] : []),
];

const composeDownView = (result: Awaited<ReturnType<typeof serverDown>>, mode: OutputMode) => {
  printResult(result, mode, {
    title: result.removed ? 'Local Malm server stopped' : 'No local Malm server to stop',
    next: downNext({
      ...result,
      fallback: imagesKeptNote,
      imagesKept: result.images === undefined,
    }),
    fields: composeDownFields(result),
    ...(result.warnings.length ? { tone: 'warning' as const } : {}),
  });
};

const registerDown = (server: Command, mode: () => OutputMode): void => {
  server
    .command('down')
    .description('Stop the local server and delete its data, volumes and credentials')
    .option('--remove-images', 'Also delete the Malm images the server pulled or built')
    .action(async (options: { removeImages?: true }) => {
      composeDownView(await serverDown({ removeImages: options.removeImages === true }), mode());
    });
};

const registerStatus = (server: Command, mode: () => OutputMode): void => {
  server
    .command('status')
    .description('Report the local server, its services and whether the API answers')
    .action(async () => {
      const result = await composeStatus();
      printResult(result, mode(), composeStatusView(result));
      if (result.api.error) {
        process.exitCode = 1;
      }
    });
};

const registerLogs = (server: Command, mode: () => OutputMode): void => {
  server
    .command('logs')
    .description('Stream one service’s logs')
    .argument('<target>', 'api, controller, postgresql, object-store or report-publisher')
    .option('--tail <lines>', 'Lines of history before streaming', '200')
    .option('--follow', 'Keep streaming new lines')
    .action(async (target: string, raw: { tail?: string; follow?: boolean }) => {
      const service = composeLogService(target);
      const json = mode() === 'json';
      if (json) {
        // A reader that left, as in `| head -1`, is a stop: serverLogs ends Docker on SIGTERM.
        process.stdout.on('error', (error: NodeJS.ErrnoException) => {
          if (error.code !== 'EPIPE') {
            throw error;
          }
          process.emit('SIGTERM', 'SIGTERM');
        });
      }
      await serverLogs(
        service,
        { tail: raw.tail ?? '200', follow: raw.follow === true },
        {
          onLine: json
            ? (line) => {
                process.stdout.write(`${JSON.stringify({ event: 'progress', line })}\n`);
              }
            : undefined,
        },
      );
      if (json) {
        printResult({ service }, 'json', {
          title: `${service} logs`,
          next: 'Run malm server status to see which services are running.',
        });
      }
    });
};

const registerReset = (server: Command, mode: () => OutputMode, packageRoot: string): void => {
  server
    .command('reset')
    .description('Wipe local Malm data and install the server again')
    .option('--source <directory>', 'Malm source checkout to build images from')
    .option('--yes', 'Skip the confirmation prompt')
    .action(async (raw: { source?: string; yes?: boolean }) => {
      const selectedMode = mode();
      const result = await composeReset(raw, {
        packageRoot,
        stdinIsTty: selectedMode === 'human' && process.stdin.isTTY,
        progress: (message) => {
          serverProgress(selectedMode, message);
        },
        log: (message) => {
          serverProgress(selectedMode, message);
        },
      });
      const shown = await printAdminPassword(result);
      printResult(shown, selectedMode, {
        title: 'Local Malm server was reset',
        fields: [
          ['API', result.origin],
          ['Runtime', 'Docker Compose'],
          ['Compose', result.directory],
          ['Profile', result.profile],
        ],
        next: [...shown.next, ...result.warnings].join('\n'),
        ...(result.warnings.length ? { tone: 'warning' as const } : {}),
      });
    });
};

export const registerServerCommands = (
  program: Command,
  mode: () => OutputMode,
  packageRoot: string,
): void => {
  const server = program.command('server').description('Run a local Malm server in Docker');
  registerUp(server, mode, packageRoot);
  registerDown(server, mode);
  registerStatus(server, mode);
  registerLogs(server, mode);
  registerReset(server, mode, packageRoot);
};
