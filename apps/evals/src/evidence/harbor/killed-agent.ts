// Harbor names the exit on its first line.
const exitCode = /^Command failed \(exit (-?\d+)\)/u;

// SIGKILL is what the sandbox memory limit sends.
const sigkill: Record<string, string> = { '137': 'exit code 137', '-9': 'signal 9' };

/** The cause to show for an agent process a signal ended, instead of the tail of its output. */
export const killedAgentMessage = (exception: {
  exception_type: string;
  exception_message?: string | null | undefined;
}) => {
  const exit = exitCode.exec(String(exception.exception_message))?.[1];
  if (exception.exception_type !== 'NonZeroAgentExitCodeError' || !exit) {
    return undefined;
  }
  if (sigkill[exit]) {
    return `The agent was killed, likely out of memory (${sigkill[exit]}).`;
  }
  // A shell reports a signal as 128 plus its number; some sandboxes report a negative code.
  const code = Number(exit);
  return code < 0 || (code > 128 && code <= 192)
    ? `The agent was stopped by a signal before it finished (exit code ${exit}).`
    : undefined;
};
