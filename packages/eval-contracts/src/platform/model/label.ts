/**
 * The model as people read it, naming the host only when it is not the lab's own API. Records made
 * before the harness, model and host shape have no host. No imports: the web app bundles this file.
 */
export const agentModelLabel = ({ model, host }: { model: string; host?: string }): string =>
  host === undefined || model.startsWith(`${host}/`) ? model : `${model} (${host})`;
