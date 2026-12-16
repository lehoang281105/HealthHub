const amqp = require('amqplib');

async function connect(url = process.env.RABBITMQ_URL, socketOptions) {
  const connection = await amqp.connect(url, socketOptions);
  connection.on('error', err => console.error('RabbitMQ connection:', err.message));
  return connection;
}

async function publish(connection, queue, event) {
  const channel = await connection.createConfirmChannel();
  channel.on('error', err => console.error('RabbitMQ publisher:', err.message));
  try {
    await channel.assertQueue(queue, { durable: true });
    channel.sendToQueue(queue, Buffer.from(JSON.stringify(event)), {
      persistent: true, contentType: 'application/json'
    });
    await channel.waitForConfirms();
  } finally {
    await channel.close().catch(() => {});
  }
}

async function consume(connection, queue, handle) {
  const channel = await connection.createConfirmChannel();
  channel.on('error', err => console.error('RabbitMQ consumer:', err.message));
  const retryQueue = queue + '.retry';
  const deadLetterQueue = queue + '.dlq';
  const maxAttempts = Number(process.env.BUS_MAX_ATTEMPTS) || 3;
  const retryMs = Number(process.env.BUS_RETRY_DELAY_MS) || 5000;
  try {
    await channel.assertQueue(queue, { durable: true });
    await channel.assertQueue(retryQueue, {
      durable: true, deadLetterExchange: '', deadLetterRoutingKey: queue
    });
    await channel.assertQueue(deadLetterQueue, { durable: true });
    await channel.prefetch(1);
    await channel.consume(queue, async msg => {
      if (!msg) {
        await channel.close().catch(() => {});
        return;
      }
      try {
        await handle(JSON.parse(msg.content.toString('utf8')));
        channel.ack(msg);
      } catch (err) {
        const headers = msg.properties.headers || {};
        const attempts = (Number(headers['x-healthhub-attempt']) || 0) + 1;
        const toDeadLetter = attempts >= maxAttempts;
        try {
          channel.sendToQueue(toDeadLetter ? deadLetterQueue : retryQueue, msg.content, {
            persistent: true,
            contentType: msg.properties.contentType,
            headers: { 'x-healthhub-attempt': attempts, 'x-healthhub-last-error': String(err.message).slice(0, 500) },
            ...(!toDeadLetter && { expiration: String(retryMs) })
          });
          // Keep the original delivery until RabbitMQ confirms the replacement.
          await channel.waitForConfirms();
          channel.ack(msg);
        } catch (publishError) {
          console.error('RabbitMQ could not move failed delivery:', publishError.message);
          await channel.close().catch(() => {});
        }
      }
    });
    return channel;
  } catch (err) {
    await channel.close().catch(() => {});
    throw err;
  }
}
module.exports = { connect, publish, consume };
