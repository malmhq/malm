/**
 * Where Harbor saves one trial's evidence, relative to the trial folder. Files may be missing
 * if the trial stopped before that step.
 */
export const harborEvidenceLayout = {
  // Whether execution finished, any recorded errors, and timing/usage for its steps.
  // Finishing execution does not mean the CLI/MCP passed its checks.
  result: 'result.json',

  // Messages, tool calls and responses recorded while the agent attempted the task.
  // This only shows what the agent logged; some actions or output may be missing.
  taskTrajectory: 'steps/task/agent/trajectory.json',

  // The conversation where the agent reports its outcome, difficulties and suggestions.
  // These are the agent's claims, not independently verified findings.
  debriefTrajectory: 'steps/debrief/agent/trajectory.json',

  // Lists the output paths Harbor tried to save after the task and whether each
  // collection succeeded, was empty, failed or was skipped. Not the file contents.
  taskArtifacts: 'steps/task/artifacts/manifest.json',

  // The same collection record for the debrief step. It does not contain the
  // agent's feedback; that response is recorded in the debrief conversation.
  debriefArtifacts: 'steps/debrief/artifacts/manifest.json',

  // Original agent logs and session files from the task, alongside the trajectory.
  // Exact filenames vary between agents.
  taskAgentDirectory: 'steps/task/agent',

  // Output and timestamps of the user's preparation script; only with preparation.script, and
  // an interrupted log may lack an exit.
  preparationLog: 'steps/task/agent/scenario-preparation.log',

  // Original agent logs and session files retained after the debrief.
  debriefAgentDirectory: 'steps/debrief/agent',

  // Harbor's own log for this trial: setup, execution, collection and cleanup messages.
  // This is not a complete Docker log or a record of every CLI/MCP call.
  diagnostics: 'trial.log',
} as const;
