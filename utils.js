"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.newId = exports.wrap = exports.AppError = void 0;
exports.ok = ok;
exports.requireFields = requireFields;
exports.signToken = signToken;
exports.verifyToken = verifyToken;
exports.finiteNumber = finiteNumber;
exports.parseSmsCommand = parseSmsCommand;
exports.safeEqualHex = safeEqualHex;
exports.consumeRateLimit = consumeRateLimit;
exports.verifySmsWebhook = verifySmsWebhook;
const crypto_1 = require("crypto");
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const config_1 = require("./config");
const db_1 = require("./db");
const SMS_WEBHOOK_MAX_AGE_MS = 5 * 60 * 1000;
class AppError extends Error {
    status;
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}
exports.AppError = AppError;
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
exports.wrap = wrap;
const newId = () => (0, crypto_1.randomUUID)();
exports.newId = newId;
function ok(res, data, status = 200) {
    res.status(status).json(data);
}
function requireFields(body, fields) {
    for (const field of fields) {
        if (body?.[field] === undefined || body?.[field] === null || body?.[field] === '') {
            throw new AppError(400, `Missing required field: ${field}`);
        }
    }
}
function signToken(user) {
    return jsonwebtoken_1.default.sign({ role: user.role, phone: user.phone }, config_1.config.jwtSecret, {
        subject: user.id,
        expiresIn: '30d',
    });
}
function verifyToken(token) {
    try {
        const payload = jsonwebtoken_1.default.verify(token, config_1.config.jwtSecret);
        return {
            id: String(payload.sub),
            role: payload.role,
            phone: String(payload.phone || ''),
        };
    }
    catch {
        throw new AppError(401, 'Invalid or expired token');
    }
}
function finiteNumber(value, label) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0)
        throw new AppError(400, `${label} must be a positive number`);
    return n;
}
function parseSmsCommand(text) {
    const parts = String(text || '').trim().split(/\s+/);
    if (!parts.length || !parts[0])
        return null;
    return { command: parts[0].toUpperCase(), args: parts.slice(1) };
}
function safeEqualHex(left, right) {
    const a = Buffer.from(left.toLowerCase(), 'hex');
    const b = Buffer.from(right.toLowerCase(), 'hex');
    return a.length === b.length && (0, crypto_1.timingSafeEqual)(a, b);
}
async function markSmsWebhookSeen(key) {
    await (0, db_1.query)('DELETE FROM webhook_events WHERE expires_at <= now()');
    const nonce = (0, crypto_1.randomUUID)();
    await (0, db_1.query)(`INSERT INTO webhook_events(key, owner_nonce, expires_at)
     VALUES($1, $2, now() + interval '10 minutes')
     ON CONFLICT (key) DO NOTHING`, [key, nonce]);
    const stored = await (0, db_1.one)('SELECT owner_nonce FROM webhook_events WHERE key = $1', [key]);
    if (!stored || stored.owner_nonce !== nonce)
        throw new AppError(400, 'Duplicate SMS webhook');
}
async function consumeRateLimit(key, max, windowMs) {
    const resetAt = new Date(Date.now() + windowMs).toISOString();
    await (0, db_1.query)('DELETE FROM rate_limits WHERE reset_at <= now()');
    const row = await (0, db_1.one)(`INSERT INTO rate_limits(key, count, reset_at) VALUES($1, 1, $2)
     ON CONFLICT (key) DO UPDATE SET count = rate_limits.count + 1
     RETURNING count`, [key, resetAt]);
    return Number(row?.count || 0) <= max;
}
async function verifySmsWebhook(req) {
    const body = req.body || {};
    if (config_1.config.twilio.token) {
        const signature = String(req.get('X-Twilio-Signature') || '');
        if (!signature)
            throw new AppError(401, 'Missing SMS webhook signature');
        const base = config_1.config.publicBaseUrl.replace(/\/$/, '');
        const url = base
            ? base + req.originalUrl
            : `${req.protocol}://${req.get('host') || ''}${req.originalUrl}`;
        let valid = false;
        try {
            valid = !!require('twilio').validateRequest(config_1.config.twilio.token, signature, url, body);
        }
        catch {
            valid = false;
        }
        if (!valid)
            throw new AppError(401, 'Invalid SMS webhook signature');
        const replayKey = String(body.MessageSid ||
            body.message_sid ||
            (0, crypto_1.createHmac)('sha256', config_1.config.twilio.token).update(signature + JSON.stringify(body)).digest('hex'));
        await markSmsWebhookSeen('twilio:' + replayKey);
        return 'twilio';
    }
    if (!config_1.config.smsWebhookSecret) {
        throw new AppError(503, 'SMS webhook is not configured');
    }
    const signature = String(req.get('X-TechMatch-Signature') || '');
    const match = /^v1=(\d+)\.([a-f0-9]+)\.([a-f0-9]{64})$/i.exec(signature);
    if (!match)
        throw new AppError(401, 'Invalid SMS webhook signature format');
    const [, rawTimestamp, nonce, digest] = match;
    const timestamp = Number(rawTimestamp);
    if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > SMS_WEBHOOK_MAX_AGE_MS) {
        throw new AppError(401, 'Stale SMS webhook');
    }
    const raw = req.rawBody || Buffer.from(JSON.stringify(body));
    const expected = (0, crypto_1.createHmac)('sha256', config_1.config.smsWebhookSecret)
        .update(`${rawTimestamp}.${nonce}.`)
        .update(raw)
        .digest('hex');
    if (!safeEqualHex(expected, digest))
        throw new AppError(401, 'Invalid SMS webhook signature');
    await markSmsWebhookSeen('hmac:' + nonce);
    return 'hmac';
}
//# sourceMappingURL=utils.js.map