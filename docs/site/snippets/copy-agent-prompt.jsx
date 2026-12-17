export const CopyAgentPrompt = () => {
  const prompt = `Onboard me onto Malm: fetch https://malmhq.com/onboarding.md and follow it. If you can run commands, use curl so you get the text verbatim.`;
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(prompt).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <div className="not-prose my-6 rounded-xl border border-zinc-200 dark:border-zinc-800 p-4 flex items-center justify-between gap-4">
      <div>
        <div className="font-semibold">Let your agent set up Malm</div>
        <div className="text-sm text-zinc-600 dark:text-zinc-400">
          Paste into Claude Code, Codex or Cursor. It fetches the onboarding guide and follows it.
        </div>
      </div>
      <button
        type="button"
        onClick={copy}
        className="shrink-0 px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800"
      >
        {copied ? 'Copied' : 'Copy setup prompt'}
      </button>
    </div>
  );
};
