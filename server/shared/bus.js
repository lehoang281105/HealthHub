const amqp = require('amqplib');

async function connect(url = process.env.RABBITMQ_URL) {
  const connection = await amqp.connect(url);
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
    await channel.close().catch(() => {}); // A closed channel must not mask the publish result.
  }
}

async function consume(connection, queue, handle) {
  const channel = await connection.createChannel();
  channel.on('error', err => console.error('RabbitMQ consumer:', err.message));
  try {
    await channel.assertQueue(queue, { durable: true });
    await channel.prefetch(1);
    await channel.consume(queue, async msg => {
      if (!msg) return;
      try {
        await handle(JSON.parse(msg.content.toString('utf8')));
        channel.ack(msg);
      } catch (err) {
        // Closing requeues the delivery without spinning before retry/DLQ is added.
        console.error('RabbitMQ consumer stopped:', err.message);
        await channel.close().catch(() => {});
      }
    });
    return channel;
  } catch (err) {
    await channel.close().catch(() => {});
    throw err;
  }
}
module.exports = { connect, publish, consume };
