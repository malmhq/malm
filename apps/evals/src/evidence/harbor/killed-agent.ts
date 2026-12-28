// Harbor names the exit on its first line. SIGKILL is what the sandbox memory limit sends.
const sigkillExit = /^Command failed \(exit (137|-9)\)/u;

/** The cause to show for an agent process that was killed, instead of the tail of its output. */
export const killedAgentMessage = (exception: {
  exception_type: string;
  exception_message?: string | null | undefined;
}) => {
  const exit =
    exception.exception_type === 'NonZeroAgentExitCodeError'
      ? sigkillExit.exec(exception.exception_message ?? '')?.[1]
      : undefined;
  return exit
    ? `The agent was killed, likely out of memory (${exit === '-9' ? 'signal 9' : 'exit code 137'}).`
    : undefined;
};
