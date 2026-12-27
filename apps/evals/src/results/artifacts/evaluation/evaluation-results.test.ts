import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { evaluationResults } from './evaluation-results.fixture.ts';
import {
  writeResultArtifacts,
  writeResultArtifactsFromResults,
} from '../../write-result-artifacts.ts';

test('a trial log with a Claude setup token is redacted in the written result artifacts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'malm-result-token-'));
  try {
    const token = `sk-ant-oat01-${'a'.repeat(80)}-sentinel`;
    const input = evaluationResults();
    const execution = input.executions[0];
    expect.assert(execution);
    execution.directory = root;
    execution.report = { status: 'missing', path: join(root, 'results/report.html') };
    const trial = execution.trials[0];
    expect.assert(trial);
    trial.evidence.harbor = {
      status: 'available',
      result: 'harbor/result.json',
      reason: null,
      failure: null,
      task_history: {
        status: 'available',
        path: 'harbor/trajectory.json',
        reason: null,
      },
      warnings: [],
      steps: { task: null, debrief: null },
      references: {},
      coverage: { taskArtifacts: 'available', debriefArtifacts: 'available' },
      artifacts: [],
    };
    await mkdir(join(root, 'harbor'));
    await writeFile(
      join(root, 'harbor/trajectory.json'),
      JSON.stringify({
        schema_version: '1',
        session_id: 'private-session',
        steps: [
          {
            step_id: 1,
            source: 'agent',
            message: `Provider rejected the setup token ${token} and stopped.`,
          },
        ],
      }),
    );

    const artifacts = await writeResultArtifactsFromResults(input, '2026-09-22T10:03:00.000Z', {
      secrets: [],
    });
    expect({ report: artifacts.report.status, results: artifacts.results.status }).toStrictEqual({
      report: 'available',
      results: 'available',
    });
    const tracePath = join(
      artifacts.report.path,
      '../traces/scenario-0-coding-agent-0-repeat-1.json',
    );
    const written = await Promise.all(
      [artifacts.report.path, artifacts.results.path, tracePath].map((path) =>
        readFile(path, 'utf8'),
      ),
    );
    for (const content of written) {
      expect(content).not.toContain(token);
    }
    expect(await readFile(tracePath, 'utf8')).toContain('[REDACTED]');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a known value shorter than 8 characters is skipped instead of rewriting the report page', async () => {
  const root = await mkdtemp(join(tmpdir(), 'malm-result-short-secret-'));
  try {
    const input = evaluationResults();
    const execution = input.executions[0];
    expect.assert(execution);
    execution.directory = root;
    execution.report = { status: 'missing', path: join(root, 'results/report.html') };
    const trial = execution.trials[0];
    expect.assert(trial);
    trial.evidence.harbor = {
      status: 'available',
      result: 'harbor/result.json',
      reason: null,
      failure: null,
      task_history: {
        status: 'available',
        path: 'harbor/trajectory.json',
        reason: null,
      },
      warnings: [],
      steps: { task: null, debrief: null },
      references: {},
      coverage: { taskArtifacts: 'available', debriefArtifacts: 'available' },
      artifacts: [],
    };
    await mkdir(join(root, 'harbor'));
    await writeFile(
      join(root, 'harbor/trajectory.json'),
      JSON.stringify({
        schema_version: '1',
        session_id: 'private-session',
        steps: [{ step_id: 1, source: 'agent', message: 'Listed inventory.' }],
      }),
    );
    await writeFile(
      join(root, 'execution.json'),
      JSON.stringify({
        config: {
          agents: {
            trials: [
              {
                harness: 'codex',
                model: 'openai/test/model',
                auth: { kind: 'api-key', key_env: 'TEST_MODEL_KEY' },
              },
            ],
          },
        },
      }),
    );

    const artifacts = await writeResultArtifactsFromResults(input, '2026-09-22T10:03:00.000Z', {
      secrets: ['display'],
    });
    const page = await readFile(artifacts.report.path, 'utf8');
    expect({
      stylesheet: page.includes('display:'),
      limitation: page.includes('shorter than 8 characters'),
    }).toStrictEqual({ stylesheet: true, limitation: true });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('missing saved results return artifact failures without creating a phantom execution', async () => {
  const root = await mkdtemp(join(tmpdir(), 'malm-missing-result-artifacts-'));
  const previous = process.env['MALM_HOME'];
  process.env['MALM_HOME'] = root;
  try {
    const artifacts = await writeResultArtifacts('missing-evaluation', 'eval-missing');

    expect(artifacts).toStrictEqual({
      report: {
        status: 'failed',
        path: join(
          root,
          'evaluations/missing-evaluation/executions/eval-missing/results/report.html',
        ),
        message:
          'Result artifact generation failed while reading saved results for eval-missing. Saved execution and grades are unchanged.',
        hint: 'Check that the saved execution exists and is readable, then retry result generation; no agent execution is needed.',
      },
      results: {
        status: 'failed',
        path: join(
          root,
          'evaluations/missing-evaluation/executions/eval-missing/results/results.json',
        ),
        message:
          'Result artifact generation failed while reading saved results for eval-missing. Saved execution and grades are unchanged.',
        hint: 'Check that the saved execution exists and is readable, then retry result generation; no agent execution is needed.',
      },
    });
    await expect(
      access(join(root, 'evaluations/missing-evaluation/executions/eval-missing')),
    ).rejects.toThrow(/ENOENT/u);
  } finally {
    if (previous === undefined) {
      delete process.env['MALM_HOME'];
    } else {
      process.env['MALM_HOME'] = previous;
    }
    await rm(root, { recursive: true, force: true });
  }
});
