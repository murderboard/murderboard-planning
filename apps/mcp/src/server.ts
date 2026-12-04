import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { defaultDbTarget, openDb } from '@murderboard/core';
import { createServer } from './tools';

// stdout carries the MCP protocol, so anything for humans goes to stderr.
const dbPath = defaultDbTarget();
const { db, close } = await openDb(dbPath);
const readOnly = ['1', 'true', 'yes'].includes((process.env.MURDERBOARD_MCP_READONLY ?? '').toLowerCase());
const server = createServer(db, { readOnly });
await server.connect(new StdioServerTransport());
console.error(`murderboard MCP server ready (db: ${dbPath}${readOnly ? ', read-only' : ''})`);

const shutdown = () => {
  void server.close().finally(async () => {
    await close();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
