// Loaded into the API under test: every outgoing HTTPS call reaches the fake provider on loopback.
// Only DNS and the socket are replaced, so the public-address check and TLS verification still run.
import { Resolver } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { Agent } from 'node:https';
import { connect } from 'node:tls';

Object.assign(Resolver.prototype, {
  resolve4: () => Promise.resolve(['93.184.216.34']),
  resolve6: () => Promise.resolve([]),
});
Object.assign(Agent.prototype, {
  createConnection: ({ servername }: { servername: string }) =>
    connect({
      host: '127.0.0.1',
      port: Number(process.env['FAKE_PROVIDER_PORT']),
      servername,
      ca: readFileSync(process.env['FAKE_PROVIDER_CA'] ?? ''),
    }),
});
