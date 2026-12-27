import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createPaperServer } from './paper-server.ts';

// stdout belongs to the transport. No credential loading, external hosts or scheduled jobs.
const server = serveStdio(createPaperServer);
process.once('SIGINT', () => { void server.close(); });
process.once('SIGTERM', () => { void server.close(); });
