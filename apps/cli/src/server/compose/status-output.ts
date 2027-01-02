import { originArguments } from '../../api-client/account-guidance.ts';
import { shellArgument, type HumanResult } from '../../presentation.ts';
import type { ComposeStatus } from './compose.schema.ts';

/** What to run next, in the order that fixes the most likely problem first. */
const nextSteps = (status: ComposeStatus): string[] => {
  if (!status.state.exists) {
    return ['Run malm server up to start a local Malm server.'];
  }
  if (status.state.phase === 'in_progress') {
    return ['Run malm server up again to finish the install that did not complete.'];
  }
  if (status.api.error) {
    return [
      'The API did not answer. Run malm server logs api to read why, then run malm server status again.',
    ];
  }
  if (!status.compose.running) {
    return ['Run malm server up to start the recorded server again.'];
  }
  // The last login may have chosen another server, so name the one this status is about.
  const local = originArguments(status.state.origin, status.state.profile, undefined);
  return [
    `Run ${['malm', ...local].map(shellArgument).join(' ')} eval setup --init in an evaluation project.`,
  ];
};

/** The addresses the operator chose, when they differ from the local one. */
const addressFields = ({ state }: ComposeStatus) => [
  ...(state.exists && state.public_origin
    ? [['Public address', state.public_origin] as const]
    : []),
  ...(state.exists && state.publish_address
    ? [['Also published on', state.publish_address] as const]
    : []),
];

/** The human view of `malm server status` for a Compose install. */
export const composeStatusView = (status: ComposeStatus): HumanResult => ({
  title: status.compose.running
    ? 'Local Malm server is running'
    : 'No local Malm server is running',
  fields: [
    ['State', status.state.exists ? status.state.phase : 'no record'],
    ['API', status.api.reachable ? (status.api.origin ?? '') : 'not reachable'],
    ...addressFields(status),
    ['Compose', status.compose.directory],
    ...status.services.map(
      (service) =>
        [service.service, [service.state, service.health ?? ''].filter(Boolean).join(' ')] as const,
    ),
  ],
  next: [...nextSteps(status), ...(status.warnings ?? [])].join('\n'),
  ...(status.api.error || status.warnings ? { tone: 'warning' as const } : {}),
});
