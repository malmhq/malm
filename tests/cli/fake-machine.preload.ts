// Loaded into the built CLI under test: the OS credential store becomes a JSON file and
// no host name resolves, so no test can reach a real login or server.
import { registerHooks } from 'node:module';
import dns from 'node:dns';

// The tests use only the 127.0.0.1 literal, so any name lookup is a way out.
Object.assign(dns, {
  lookup: (host: string) => {
    throw new Error(`Refused to resolve ${host}.`);
  },
});

const keyring = `
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const file = process.env.FAKE_KEYRING;
const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});
const write = (entries) => writeFileSync(file, JSON.stringify(entries));
export class AsyncEntry {
  constructor(service, account) { this.name = service + '/' + account; }
  async getPassword() { return read()[this.name] ?? null; }
  async setPassword(value) { write({ ...read(), [this.name]: value }); }
  async deletePassword() {
    const { [this.name]: removed, ...rest } = read();
    write(rest);
    return removed !== undefined;
  }
}
`;

registerHooks({
  resolve: (specifier, context, next) =>
    specifier === '@napi-rs/keyring'
      ? { url: 'fake:keyring', shortCircuit: true }
      : next(specifier, context),
  load: (url, context, next) =>
    url === 'fake:keyring'
      ? { format: 'module', source: keyring, shortCircuit: true }
      : next(url, context),
});

// Piped output is read as --json, so a test asks for the person's view this way.
if (process.env['FAKE_TTY'] !== undefined) {
  process.stdin.isTTY = true;
  process.stdout.isTTY = true;
}
