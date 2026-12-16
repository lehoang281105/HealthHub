'use strict';

const bus = require('../../shared/bus');

const QUEUE = 'appointment.doctor-leave';

/**
 * Transactional outbox mức document: sự kiện nằm trong document `leaves` (published: false).
 * Mỗi chu kỳ: đọc các leaves chưa phát -> publish (publisher confirm) -> CHỈ SAU KHI gửi
 * thành công mới đặt published: true. RabbitMQ chết thì sự kiện nằm chờ trong DB.
 * Có thể phát trùng (crash giữa publish và update) -> consumer phải idempotent theo eventId.
 *
 * @param {{ db, intervalMs?: number, getConnection?: () => Promise<any>, logger?: any }} opts
 */
function startOutbox({ db, intervalMs = 1000, getConnection, logger = console }) {
  const leaves = db.collection('leaves');
  let connection = null;
  let running = false;
  let stopped = false;

  async function ensureConnection() {
    if (connection) return connection;
    const conn = await (getConnection ? getConnection() : bus.connect());
    conn.on('close', () => { if (connection === conn) connection = null; });
    conn.on('error', () => { if (connection === conn) connection = null; });
    connection = conn;
    return conn;
  }

  async function dropConnection() {
    const c = connection;
    connection = null;
    if (c) await c.close().catch(() => {});
  }

  async function tick() {
    if (running || stopped) return;
    running = true;
    try {
      const pending = await leaves.find({ published: false }).sort({ _id: 1 }).limit(50).toArray();
      if (pending.length === 0) return;
      const conn = await ensureConnection();
      for (const leave of pending) {
        await bus.publish(conn, QUEUE, leave.event);
        await leaves.updateOne({ _id: leave._id }, { $set: { published: true, publishedAt: new Date() } });
      }
    } catch (err) {
      logger.error('outbox: chưa phát được, sẽ thử lại:', err.message);
      await dropConnection();
    } finally {
      running = false;
    }
  }

  const timer = setInterval(tick, intervalMs);
  timer.unref?.();

  return {
    tick,
    async stop() {
      stopped = true;
      clearInterval(timer);
      await dropConnection();
    },
  };
}

module.exports = { startOutbox, QUEUE };

