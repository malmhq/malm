import type { components } from '#/lib/api-schema.gen';

type Config = components['schemas']['execution']['config_snapshot'];

const leadingV = /^v/u;

/** The tested version without a leading "v", when the source pins one. */
export const sourceVersion = ({ source }: Config) =>
  source !== undefined && 'version' in source ? source.version.replace(leadingV, '') : undefined;

/** The CLI command, MCP server or plugin's product under test, with its pinned version. */
export const interfaceLabel = (config: Config) => {
  const {
    interface: surface,
    company: {
      product: { name: productName },
    },
  } = config;
  let name = productName;
  if (surface.kind === 'cli') {
    name = surface.command;
  } else if (surface.kind !== 'plugin') {
    name = surface.server_name;
  }
  const version = sourceVersion(config);
  return version === undefined ? name : `${name} v${version}`;
};

/** The evaluation's name followed by the tested version, as the titles show it. */
export const evaluationTitle = (config: Config) => {
  const version = sourceVersion(config);
  return version === undefined ? config.name : `${config.name} ${version}`;
};

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/** A day without its year or time: "Dec 19". */
export const formatDay = (day: Date) =>
  day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export const formatDuration = (ms: number | null) => {
  if (ms === null) {
    return null;
  }
  const seconds = Math.round(ms / 1000);
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
};

/** A text field from a submitted form; a missing or file field reads as empty. */
export const formText = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};
