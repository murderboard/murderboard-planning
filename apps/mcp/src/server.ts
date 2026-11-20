import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { defaultDbPath, openDb } from '@murderboard/core';
import { createServer } from './tools';

// stdout carries the MCP protocol, so anything for humans goes to stderr.
const dbPath = defaultDbPath();
const { db, close } = openDb(dbPath);
const server = createServer(db);
await server.connect(new StdioServerTransport());
console.error(`murderboard MCP server ready (db: ${dbPath})`);

const shutdown = () => {
  void server.close().finally(() => {
    close();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
