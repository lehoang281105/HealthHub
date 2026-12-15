'use strict';

const { MongoClient, ObjectId } = require('mongodb');

function isValidId(id) {
  return typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id);
}

function newId() {
  return new ObjectId().toHexString();
}

/**
 * Bộ lọc _id tương thích cả trường hợp lưu chuỗi 24 ký tự hex lẫn ObjectId gốc của MongoDB.
 */
function idFilter(id) {
  if (!isValidId(id)) return { _id: id };
  return { _id: { $in: [id, new ObjectId(id)] } };
}

function createDb(defaultUrl) {
  let client = null;
  let db = null;
  let connectingPromise = null;

  async function connect(url = defaultUrl || process.env.MONGO_URL) {
    if (db) return db;
    if (connectingPromise) return connectingPromise;
    if (!url) {
      throw new Error('Thiếu biến môi trường MONGO_URL để kết nối MongoDB');
    }

    connectingPromise = (async () => {
      const nextClient = new MongoClient(url, {
        serverSelectionTimeoutMS: 5000,
      });
      await nextClient.connect();
      client = nextClient;
      db = client.db();
      return db;
    })();

    try {
      return await connectingPromise;
    } finally {
      connectingPromise = null;
    }
  }

  function getDb() {
    if (!db) {
      throw new Error('MongoDB chưa được kết nối. Hãy gọi db.connect() trước.');
    }
    return db;
  }

  function collection(name) {
    return getDb().collection(name);
  }

  async function ping() {
    if (!db) return false;
    try {
      await db.command({ ping: 1 });
      return true;
    } catch {
      return false;
    }
  }

  async function close() {
    if (client) {
      const c = client;
      client = null;
      db = null;
      await c.close();
    }
  }

  return {
    connect,
    getDb,
    collection,
    ping,
    close,
    get client() {
      return client;
    },
  };
}

const defaultInstance = createDb();

module.exports = {
  ...defaultInstance,
  createDb,
  ObjectId,
  isValidId,
  newId,
  idFilter,
};
