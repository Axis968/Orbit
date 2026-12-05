'use strict';

const path = require('node:path');
const { createApiServer } = require('./server');

const port = Number(process.env.ORBIT_PORT || 4400);
const host = process.env.ORBIT_HOST || '127.0.0.1';
const dataDir = process.env.ORBIT_DATA_DIR || path.join(process.cwd(), 'data');

async function main() {
  const dbPath = path.join(dataDir, 'orbit.db');
  const { server, db } = await createApiServer({ dbPath });
  await new Promise((resolve) => server.listen(port, host, resolve));
  console.log(`[orbit] api listening on http://${host}:${port}`);
  console.log(`[orbit] database at ${dbPath}`);

  const shutdown = () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
    // Never hang forever on stuck keep-alive sockets.
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[orbit] fatal:', err);
  process.exit(1);
});