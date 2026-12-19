const { PORT } = require('./src/config');
const { createApp } = require('./src/app');
const downloadManager = require('./src/downloadManager');

const app = createApp({ serveStatic: true });

const server = app.listen(PORT, () => {
  console.log(`TubeBatch Studio rodando em http://localhost:${PORT}`);
});

function handleShutdown() {
  downloadManager.shutdown();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', handleShutdown);
process.on('SIGTERM', handleShutdown);
