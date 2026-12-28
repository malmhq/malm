// Loaded into the built CLI under test: no host name resolves, so no test can reach a real server.
import dns from 'node:dns';

// The tests use only the 127.0.0.1 literal, so any name lookup is a way out.
Object.assign(dns, {
  lookup: (host: string) => {
    throw new Error(`Refused to resolve ${host}.`);
  },
});

// Piped output is read as --json, so a test asks for the person's view this way.
if (process.env['FAKE_TTY'] !== undefined) {
  process.stdin.isTTY = true;
  process.stdout.isTTY = true;
}
