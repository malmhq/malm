import { createServer } from 'node:http';
import { parseJson } from '@malm/contracts';
import { forwardHttpMcp } from './http-mcp-forwarder.ts';
import { EvaluationError } from '../errors.ts';
import { executionFailures } from '../errors.catalogue.ts';

const route = parseJson(process.env['MALM_MCP_ROUTE'] ?? 'null');
if (!route) {
  throw new EvaluationError(executionFailures.mcpRouteMissing);
}

createServer((request, response) => {
  if (new URL(request.url ?? '/', 'http://localhost').pathname !== '/mcp') {
    response.writeHead(404).end();
    return;
  }
  void forwardHttpMcp(route, request, response).catch(() => {
    if (!response.headersSent) {
      response.writeHead(502);
    }
    response.end();
  });
}).listen(8788, '127.0.0.1');
