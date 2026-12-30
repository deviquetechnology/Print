/**
 * Real-time notifications (Socket.IO).
 * Rooms:
 *   shop:<shopId>  shopkeeper dashboard (login token)       -> job:new, job:updated
 *   job:<jobId>    customer status page (jobId + accessKey) -> job:status, job:updated
 *   admin          superadmin panel                          -> payment:new
 * If Socket.IO is not started (tests) every emit is a no-op, and the pages keep polling as a fallback.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const { env } = require('../config/env');
const { getRedis } = require('../config/redis');

let io = null;

function initRealtime(server) {
  // required lazily so the models load after mongoose is connected
  const { User, Job } = require('../models');
  io = new Server(server, {
    path: '/socket.io',
    cors: { origin: env.corsOrigins, methods: ['GET', 'POST'] },
    pingInterval: 25000,
    pingTimeout: 20000,
    maxHttpBufferSize: 1e5, // clients only send tiny auth payloads
    transports: ['websocket', 'polling'],
  });

  // 2+ instances: a job uploaded on instance A must ring the shop dashboard connected to B
  const redis = getRedis();
  if (redis) {
    const { createAdapter } = require('@socket.io/redis-adapter');
    const sub = redis.duplicate();
    sub.on('error', (e) => console.error('[realtime] redis sub', e.message));
    io.adapter(createAdapter(redis, sub));
    console.log('[realtime] redis adapter on (multi-instance)');
  }

  io.use(async (socket, next) => {
    try {
      const a = socket.handshake.auth || {};
      if (a.token) {
        const p = jwt.verify(String(a.token), env.jwtSecret, { algorithms: ['HS256'] });
        const user = await User.findById(p.sub).select('+activeSessionId').lean();
        if (!user || !user.active) return next(new Error('UNAUTHENTICATED'));
        if ((p.tv || 0) !== (user.tokenVersion || 0)) return next(new Error('UNAUTHENTICATED'));
        if (user.role === 'shopkeeper' && (!p.sid || p.sid !== user.activeSessionId)) return next(new Error('UNAUTHENTICATED'));
        if (user.role !== 'shopkeeper' && p.sid && !(await require('./sessions').isSessionLive(p.sid))) return next(new Error('UNAUTHENTICATED'));
        socket.data.user = { id: String(user._id), role: user.role, shop: user.shop ? String(user.shop) : null };
        return next();
      }
      if (a.jobId && a.key && /^[a-f0-9]{24}$/i.test(String(a.jobId)) && /^[a-f0-9]{32}$/.test(String(a.key))) {
        const job = await Job.findById(String(a.jobId)).select('+accessKey').lean();
        const ok = job && crypto.timingSafeEqual(Buffer.from(job.accessKey), Buffer.from(String(a.key)));
        if (!ok) return next(new Error('NOT_FOUND'));
        socket.data.jobId = String(job._id);
        return next();
      }
      return next(new Error('UNAUTHENTICATED'));
    } catch {
      return next(new Error('UNAUTHENTICATED'));
    }
  });

  io.on('connection', (socket) => {
    const u = socket.data.user;
    if (u) socket.join(`user:${u.id}`);
    if (u?.role === 'shopkeeper' && u.shop) socket.join(`shop:${u.shop}`);
    if (u?.role === 'superadmin') socket.join('admin');
    if (socket.data.jobId) socket.join(`job:${socket.data.jobId}`);
  });

  console.log('[realtime] socket.io ready');
  return io;
}

const safe = (fn) => { try { fn(); } catch (e) { console.error('[realtime]', e.message); } };
const emitToShop = (shopId, event, data) => io && safe(() => io.to(`shop:${shopId}`).emit(event, data));
const emitToJob = (jobId, event, data) => io && safe(() => io.to(`job:${jobId}`).emit(event, data));
const emitToAdmin = (event, data) => io && safe(() => io.to('admin').emit(event, data));

const STATUS_TEXT = {
  pending: 'Waiting For Print',
  printed: 'Your Files Are Printed! Please Collect From The Counter.',
  done: 'Order Completed. Thank You!',
  deleted: 'Order Removed By Shop',
};

/** Tell the customer + the shop's other screens that a job changed */
function jobChanged(job, what = 'updated', extra = {}) {
  const jobId = String(job._id);
  const shopId = String(job.shop?._id || job.shop);
  const payload = { jobId, token: job.token, status: job.status, what, payment: job.payment?.status || 'none', amount: job.amount ?? null };
  if (what === 'status') {
    emitToJob(jobId, 'job:status', { ...payload, message: STATUS_TEXT[job.status] || job.status });
    // phone locked / tab closed -> Web Push still reaches the customer
    if (['printed', 'done'].includes(job.status)) {
      const slug = extra.slug || job.shop?.slug;
      const priced = job.status === 'printed' && job.amount > 0 ? ` Pay ₹${job.amount}.` : '';
      require('./push').pushToJob(jobId, {
        title: job.status === 'printed' ? `Token #${job.token} Printed!` : `Token #${job.token} Completed`,
        body: `${STATUS_TEXT[job.status]}${priced}`,
        url: slug ? `/s/${slug}` : '/',
        tag: `job-${jobId}`,
      });
    }
  }
  else emitToJob(jobId, 'job:updated', payload);
  emitToShop(shopId, 'job:updated', payload);
}

// Drops every live connection of one login (new device, logout, password reset)
const disconnectUser = (userId) => io && safe(() => io.in(`user:${userId}`).disconnectSockets(true));

async function closeRealtime() {
  if (io) await new Promise((r) => io.close(() => r()));
}

module.exports = { disconnectUser, closeRealtime, initRealtime, emitToShop, emitToJob, emitToAdmin, jobChanged };
