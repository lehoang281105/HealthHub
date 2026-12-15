const http = require('node:http');
const { MongoClient } = require('mongodb');
const bus = require('../../shared/bus');

// The reconciliation loop and doctor-leave handler will be attached here with the saga.
async function main() {
  const client = new MongoClient(process.env.MONGO_URL, { serverSelectionTimeoutMS: 2000 });
  await client.connect();
  const broker = await bus.connect();
  let stopping = false;
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'GET' || req.url !== '/health') return res.writeHead(404).end();
    let db = 'UP';
    try { await client.db().command({ ping: 1 }); } catch { db = 'DOWN'; }
    const ready = !stopping && db === 'UP';
    res.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: ready ? 'UP' : 'DOWN', db, rabbitmq: stopping ? 'DOWN' : 'UP' }));
  }).listen(process.env.PORT || 3004);
  function stop(brokerClosed = false) {
    if (stopping) return;
    stopping = true;
    server.close();
    Promise.allSettled([client.close(), ...(!brokerClosed ? [broker.close()] : [])]);
  }
  broker.once('close', () => {
    if (stopping) return;
    // Compose restarts the worker so it reconnects after RabbitMQ is back.
    process.exitCode = 1;
    stop(true);
  });
  process.once('SIGTERM', () => stop());
  process.once('SIGINT', () => stop());
}
if (require.main === module) main().catch(err => { console.error(err.message); process.exit(1); });
