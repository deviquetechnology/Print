const mongoose = require('mongoose');

mongoose.set('strictQuery', true);

async function connectDB(uri, { poolSize = 30 } = {}) {
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 15000,
    maxPoolSize: poolSize, // concurrent DB ops per instance; extra requests wait in the driver queue
    minPoolSize: 2,
    socketTimeoutMS: 45000, // a hung query never holds a request forever
    retryWrites: true,
    retryReads: true,
  });
  mongoose.connection.on('disconnected', () => console.error('[db] disconnected, driver will reconnect'));
  mongoose.connection.on('reconnected', () => console.log('[db] reconnected'));
  return mongoose.connection;
}

module.exports = { connectDB };
