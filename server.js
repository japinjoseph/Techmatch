"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const http_1 = __importDefault(require("http"));
const path_1 = __importDefault(require("path"));
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const config_1 = require("./config");
const db_1 = require("./db");
const routes_1 = require("./routes");
const socket_1 = require("./socket");
const utils_1 = require("./utils");
const DEFAULT_JSON_LIMIT = '256kb';
const UPLOAD_JSON_LIMIT = '17mb';
async function main() {
    await db_1.pool.query('SELECT 1');
    console.log('[db] connected');
    const app = (0, express_1.default)();
    const captureRawBody = (req, _res, buffer) => {
        req.rawBody = buffer;
    };
    const allowedOrigins = new Set(config_1.config.corsOrigins);
    const smallJson = express_1.default.json({ limit: DEFAULT_JSON_LIMIT, verify: captureRawBody });
    const uploadJson = express_1.default.json({ limit: UPLOAD_JSON_LIMIT, verify: captureRawBody });
    app.disable('x-powered-by');
    app.use((0, cors_1.default)({
        origin: (origin, callback) => {
            if (!origin || allowedOrigins.has(origin.replace(/\/$/, '')))
                return callback(null, true);
            callback(new utils_1.AppError(403, 'Origin not allowed'));
        },
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization'],
        maxAge: 600,
        credentials: false,
    }));
    app.use((_req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
        res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com; " +
            "img-src 'self' data: blob: https://unpkg.com; font-src 'self' data: https://unpkg.com; connect-src 'self' ws: wss:; " +
            "object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
        if (config_1.config.isProduction && (_req.secure || _req.get('x-forwarded-proto') === 'https')) {
            res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
        }
        next();
    });
    app.use((req, res, next) => {
        const upload = (req.method === 'POST' && req.path === '/api/requests') ||
            (req.method === 'PUT' && ['/api/me/profile', '/api/technicians/me'].includes(req.path)) ||
            (req.method === 'PATCH' && /^\/api\/requests\/[^/]+$/.test(req.path));
        return (upload ? uploadJson : smallJson)(req, res, next);
    });
    app.use(express_1.default.urlencoded({ extended: false, limit: DEFAULT_JSON_LIMIT, verify: captureRawBody }));
    app.use(express_1.default.static(path_1.default.join(__dirname, '..', 'public')));
    app.get('/health', (_req, res) => res.json({ ok: true, service: 'techmatch' }));
    (0, routes_1.registerRoutes)(app);
    app.use((err, _req, res, next) => {
        if (res.headersSent)
            return next(err);
        if (err?.type === 'entity.too.large' || err?.status === 413) {
            res.status(413).json({ error: 'Payload too large' });
            return;
        }
        if (err?.type === 'entity.parse.failed') {
            res.status(400).json({ error: 'Invalid JSON body' });
            return;
        }
        if (err?.name === 'MulterError') {
            if (err.code === 'LIMIT_FILE_SIZE') {
                res.status(413).json({ error: 'File too large' });
            }
            else {
                res.status(400).json({
                    error: err.code === 'LIMIT_FILE_COUNT' ? 'Too many files' : 'Invalid upload',
                });
            }
            return;
        }
        const status = err instanceof utils_1.AppError
            ? err.status
            : Number.isInteger(err?.status) && err.status >= 400 && err.status < 500
                ? err.status
                : 500;
        if (status >= 500) {
            console.error('[error]', err);
            res.status(500).json({ error: 'Internal server error' });
            return;
        }
        res.status(status).json({ error: err?.message || 'Bad request' });
    });
    const server = http_1.default.createServer(app);
    (0, socket_1.initSockets)(server);
    server.listen(config_1.config.port, () => {
        console.log(`[api] http://localhost:${config_1.config.port}`);
        console.log(`[sms] provider = ${config_1.config.smsProvider}`);
    });
}
main().catch((err) => {
    console.error('[startup]', err);
    process.exit(1);
});
//# sourceMappingURL=server.js.map