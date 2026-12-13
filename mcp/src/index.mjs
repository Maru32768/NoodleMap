import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createApiClient, DEFAULT_ORIGIN } from './client.mjs';
import { createNoodleMapMcpServer } from './server.mjs';

const token = process.env.NOODLEMAP_API_TOKEN;
if (!token) {
  console.error('NOODLEMAP_API_TOKEN is not set. Issue a 24-hour token from /account and export it.');
  process.exit(1);
}

const origin = process.env.NOODLEMAP_API_ORIGIN || DEFAULT_ORIGIN;
const api = createApiClient({ origin, token });
const server = createNoodleMapMcpServer(api);
const transport = new StdioServerTransport();
await server.connect(transport);
