/** One owner for the refusal of a rerun whose execution never saved a preparation. */
export const rerunNotPrepared = {
  message: 'This execution ended before preparation finished, so there is nothing to rerun.',
  hint: 'Run `malm eval execute` again to start a new execution.',
} as const;
