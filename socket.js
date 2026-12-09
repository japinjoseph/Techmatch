"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.initSockets = initSockets;
exports.emitToUser = emitToUser;
exports.emitToRequest = emitToRequest;
exports.isUserOnline = isUserOnline;
const socket_io_1 = require("socket.io");
const authz_1 = require("./authz");
const config_1 = require("./config");
const db_1 = require("./db");
const utils_1 = require("./utils");
let io = null;
const connections = new Map();
const allowedOrigins = new Set(config_1.config.corsOrigins);
function originAllowed(origin) {
    return !origin || allowedOrigins.has(origin.replace(/\/$/, ''));
}
function initSockets(server) {
    io = new socket_io_1.Server(server, {
        cors: {
            origin: (origin, callback) => {
                if (originAllowed(origin))
                    return callback(null, true);
                callback(new Error('Origin not allowed'));
            },
            methods: ['GET', 'POST'],
            credentials: false,
        },
        path: '/socket.io',
    });
    io.on('connection', (socket) => {
        try {
            const user = (0, utils_1.verifyToken)(String(socket.handshake.auth?.token || ''));
            const room = `user:${user.id}`;
            socket.join(room);
            socket.data.userId = user.id;
            socket.data.role = user.role;
            const presence = connections.get(user.id) || { count: 0, lastSeenAt: Date.now() };
            presence.count += 1;
            presence.lastSeenAt = Date.now();
            connections.set(user.id, presence);
            void (0, db_1.query)('UPDATE device_tokens SET last_seen_at = now() WHERE user_id = $1', [user.id]).catch(() => { });
            socket.on('join-request', async (requestId, ack) => {
                const reply = (ok, error) => {
                    if (typeof ack === 'function')
                        ack({ ok, error });
                    else if (!ok)
                        socket.emit('join-request:error', { error });
                };
                try {
                    await (0, authz_1.assertCanViewRequest)(user, String(requestId || ''));
                    socket.join(`request:${requestId}`);
                    reply(true);
                }
                catch (err) {
                    reply(false, err?.message || 'Could not verify access');
                }
            });
            socket.on('presence:ping', () => {
                const current = connections.get(user.id);
                if (current)
                    current.lastSeenAt = Date.now();
                void (0, db_1.query)('UPDATE device_tokens SET last_seen_at = now() WHERE user_id = $1', [user.id]).catch(() => { });
            });
            socket.on('disconnect', () => {
                const current = connections.get(user.id);
                if (!current)
                    return;
                current.count = Math.max(0, current.count - 1);
                current.lastSeenAt = Date.now();
                if (current.count === 0)
                    connections.delete(user.id);
                else
                    connections.set(user.id, current);
            });
        }
        catch {
            socket.disconnect(true);
        }
    });
}
function emitToUser(userId, event, payload) {
    io?.to(`user:${userId}`).emit(event, payload);
}
function emitToRequest(requestId, event, payload) {
    io?.to(`request:${requestId}`).emit(event, payload);
}
function isUserOnline(userId) {
    const presence = connections.get(userId);
    return (!!presence &&
        presence.count > 0 &&
        Date.now() - presence.lastSeenAt <= config_1.config.offlineAfterMinutes * 60_000);
}
//# sourceMappingURL=socket.js.map