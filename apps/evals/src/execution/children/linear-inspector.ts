import {
  linearObservationErrorCode,
  runLinearInspector,
} from '../../observation/linear/inspector.ts';

try {
  const uid = process.getuid?.();
  const { stdout } = await runLinearInspector({
    uid,
    environment: Object.keys(process.env),
    stream: process.stdin,
  });
  process.stdout.write(stdout);
} catch (error) {
  process.stderr.write(JSON.stringify({ error: linearObservationErrorCode(error) }) + '\n');
  process.exitCode = 1;
}
