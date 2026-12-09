"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerRoutes = registerRoutes;
const express_1 = __importDefault(require("express"));
const multer_1 = __importDefault(require("multer"));
const middleware_1 = require("./middleware");
const smsCommands_1 = require("./smsCommands");
const svc = __importStar(require("./services"));
const utils_1 = require("./utils");
function registerRoutes(app) {
    const api = express_1.default.Router();
    const upload = (0, multer_1.default)({
        storage: multer_1.default.memoryStorage(),
        limits: { fileSize: 30_000_000, files: 6, fields: 20 },
    });
    const requestUpload = upload.fields([
        { name: 'photos', maxCount: 5 },
        { name: 'video', maxCount: 1 },
    ]);
    function requestInput(req) {
        const body = { ...req.body };
        if (typeof body.needs_inspection === 'string') {
            body.needs_inspection = body.needs_inspection === 'true';
        }
        const files = req.files;
        if (files?.photos?.length) {
            body.photoFiles = files.photos.map((file) => ({
                buffer: file.buffer,
                mimetype: file.mimetype,
                originalname: file.originalname,
                size: file.size,
            }));
        }
        if (files?.video?.length) {
            const file = files.video[0];
            body.videoFile = {
                buffer: file.buffer,
                mimetype: file.mimetype,
                originalname: file.originalname,
                size: file.size,
            };
        }
        return body;
    }
    api.post('/auth/request-otp', (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['phone']);
        (0, utils_1.ok)(res, await svc.requestOtp(req.body));
    }));
    api.post('/auth/verify-otp', (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['phone', 'code']);
        (0, utils_1.ok)(res, await svc.verifyOtp(req.body.phone, req.body.code));
    }));
    api.post('/auth/register', (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['phone', 'name', 'password', 'role']);
        (0, utils_1.ok)(res, await svc.register(req.body), 201);
    }));
    api.post('/auth/login', (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['phone', 'password']);
        (0, utils_1.ok)(res, await svc.loginWithPassword(req.body.phone, req.body.password));
    }));
    api.post('/auth/password-reset/request', (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['phone']);
        (0, utils_1.ok)(res, await svc.requestPasswordReset(req.body));
    }));
    api.post('/auth/password-reset/verify', (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['phone', 'code']);
        (0, utils_1.ok)(res, await svc.loginWithResetCode(req.body.phone, req.body.code));
    }));
    api.post('/auth/password-reset/confirm', (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['phone', 'code', 'new_password']);
        (0, utils_1.ok)(res, await svc.resetPasswordWithCode(req.body));
    }));
    api.put('/me/password', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['new_password']);
        (0, utils_1.ok)(res, await svc.changePassword((0, middleware_1.currentUser)(req).id, req.body));
    }));
    api.get('/auth/me', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.me((0, middleware_1.currentUser)(req).id));
    }));
    api.put('/me/profile', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.updateMyProfile((0, middleware_1.currentUser)(req).id, req.body));
    }));
    api.get('/users/:id', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.getPublicProfile(req.params.id));
    }));
    api.get('/technicians', (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.listTechnicians(String(req.query.skill || ''), String(req.query.search || '')));
    }));
    api.get('/technicians/me', middleware_1.auth, (0, middleware_1.roles)('technician'), (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.getProfile((0, middleware_1.currentUser)(req).id));
    }));
    api.put('/technicians/me', middleware_1.auth, (0, middleware_1.roles)('technician'), (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.upsertProfile((0, middleware_1.currentUser)(req).id, req.body));
    }));
    api.get('/technicians/:id', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.getTechnicianProfile(req.params.id));
    }));
    api.post('/technicians/availability', middleware_1.auth, (0, middleware_1.roles)('technician'), (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['available']);
        (0, utils_1.ok)(res, await svc.setAvailability((0, middleware_1.currentUser)(req).id, !!req.body.available));
    }));
    api.get('/technicians/:id/reviews', (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.listReviews(req.params.id));
    }));
    api.post('/requests', middleware_1.auth, (0, middleware_1.roles)('homeowner'), requestUpload, (0, utils_1.wrap)(async (req, res) => {
        const body = requestInput(req);
        (0, utils_1.requireFields)(body, ['category', 'title']);
        (0, utils_1.ok)(res, await svc.createRequest((0, middleware_1.currentUser)(req).id, body), 201);
    }));
    api.get('/requests', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        const user = (0, middleware_1.currentUser)(req);
        (0, utils_1.ok)(res, await svc.listRequests({
            userId: user.id,
            role: user.role,
            status: String(req.query.status || '') || undefined,
            category: String(req.query.category || '') || undefined,
            scope: String(req.query.scope || '') || undefined,
        }));
    }));
    api.get('/requests/:id', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.getRequestForUser(req.params.id, (0, middleware_1.currentUser)(req)));
    }));
    api.get('/requests/:id/comments', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.listRequestComments(req.params.id, (0, middleware_1.currentUser)(req)));
    }));
    api.post('/requests/:id/comments', middleware_1.auth, (0, middleware_1.roles)('technician'), (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.addRequestComment(req.params.id, (0, middleware_1.currentUser)(req).id, req.body), 201);
    }));
    api.patch('/requests/:id/status', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['status']);
        const user = (0, middleware_1.currentUser)(req);
        (0, utils_1.ok)(res, await svc.updateRequestStatus(req.params.id, req.body.status, user.id, user.role));
    }));
    api.patch('/requests/:id', middleware_1.auth, requestUpload, (0, utils_1.wrap)(async (req, res) => {
        const user = (0, middleware_1.currentUser)(req);
        (0, utils_1.ok)(res, await svc.updateRequest(req.params.id, user.id, user.role, requestInput(req)));
    }));
    api.delete('/requests/:id', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        const user = (0, middleware_1.currentUser)(req);
        (0, utils_1.ok)(res, await svc.deleteRequest(req.params.id, user.id, user.role));
    }));
    api.get('/requests/:id/bids', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.listBids({ requestId: req.params.id }, (0, middleware_1.currentUser)(req)));
    }));
    api.get('/requests/:id/inspections', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.listInspections(req.params.id, undefined, undefined, (0, middleware_1.currentUser)(req)));
    }));
    api.post('/bids', middleware_1.auth, (0, middleware_1.roles)('technician'), (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['request_id', 'amount']);
        (0, utils_1.ok)(res, await svc.placeBid((0, middleware_1.currentUser)(req).id, req.body), 201);
    }));
    api.get('/bids', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        const user = (0, middleware_1.currentUser)(req);
        (0, utils_1.ok)(res, await svc.listBids({
            requestId: String(req.query.request_id || '') || undefined,
            technicianId: user.role === 'technician'
                ? String(req.query.technician_id || user.id)
                : undefined,
        }, user));
    }));
    api.post('/bids/:id/accept', middleware_1.auth, (0, middleware_1.roles)('homeowner'), (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.acceptBid(req.params.id, (0, middleware_1.currentUser)(req).id));
    }));
    api.post('/bids/:id/reject', middleware_1.auth, (0, middleware_1.roles)('homeowner'), (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.rejectBid(req.params.id, (0, middleware_1.currentUser)(req).id));
    }));
    api.post('/bids/:id/withdraw', middleware_1.auth, (0, middleware_1.roles)('technician'), (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.withdrawBid(req.params.id, (0, middleware_1.currentUser)(req).id));
    }));
    api.get('/inspections', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        const user = (0, middleware_1.currentUser)(req);
        (0, utils_1.ok)(res, await svc.listInspections(String(req.query.request_id || '') || undefined, user.role === 'technician' ? user.id : undefined, user.role === 'homeowner' ? user.id : undefined, user));
    }));
    api.post('/inspections/:id/complete', middleware_1.auth, (0, middleware_1.roles)('technician'), (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['final_amount']);
        (0, utils_1.ok)(res, await svc.completeInspection(req.params.id, (0, middleware_1.currentUser)(req).id, req.body.notes || '', req.body.final_amount));
    }));
    api.get('/jobs', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        const user = (0, middleware_1.currentUser)(req);
        (0, utils_1.ok)(res, await svc.listJobs(user.id, user.role));
    }));
    api.get('/jobs/:id', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.getJobForUser(req.params.id, (0, middleware_1.currentUser)(req)));
    }));
    api.post('/jobs/:id/status', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['status']);
        const user = (0, middleware_1.currentUser)(req);
        (0, utils_1.ok)(res, await svc.updateJobStatus(req.params.id, user.id, user.role, req.body.status));
    }));
    api.post('/reviews', middleware_1.auth, (0, middleware_1.roles)('homeowner'), (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['job_id']);
        (0, utils_1.ok)(res, await svc.createReview((0, middleware_1.currentUser)(req).id, req.body), 201);
    }));
    api.get('/reviews/technician/:id', (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.listReviews(req.params.id));
    }));
    api.post('/devices/register', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['token']);
        (0, utils_1.ok)(res, await svc.registerDevice((0, middleware_1.currentUser)(req).id, req.body.token));
    }));
    api.post('/devices/heartbeat', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.heartbeat((0, middleware_1.currentUser)(req).id));
    }));
    api.get('/notifications', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.listNotifications((0, middleware_1.currentUser)(req).id));
    }));
    api.post('/notifications/:id/read', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.markNotificationRead(req.params.id, (0, middleware_1.currentUser)(req).id));
    }));
    api.post('/messages', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.requireFields)(req.body, ['request_id', 'body']);
        (0, utils_1.ok)(res, await svc.sendMessage((0, middleware_1.currentUser)(req).id, req.body), 201);
    }));
    api.get('/messages', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        const requestId = String(req.query.request_id || '');
        if (!requestId)
            throw new utils_1.AppError(400, 'request_id is required');
        (0, utils_1.ok)(res, await svc.listMessages((0, middleware_1.currentUser)(req).id, requestId));
    }));
    api.get('/conversations', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.listConversations((0, middleware_1.currentUser)(req).id));
    }));
    api.post('/messages/:id/read', middleware_1.auth, (0, utils_1.wrap)(async (req, res) => {
        (0, utils_1.ok)(res, await svc.markMessageRead(req.params.id, (0, middleware_1.currentUser)(req).id));
    }));
    api.post('/sms/inbound', (0, utils_1.wrap)(async (req, res) => {
        const forwarded = String(req.get('x-forwarded-for') || '').split(',')[0].trim();
        const ip = forwarded || req.socket.remoteAddress || 'unknown';
        if (!(await (0, utils_1.consumeRateLimit)('sms:in:' + ip, 30, 60_000))) {
            throw new utils_1.AppError(429, 'Too many webhook requests');
        }
        await (0, utils_1.verifySmsWebhook)(req);
        const from = req.body.From || req.body.from || req.body.sender;
        const message = req.body.Body || req.body.message || req.body.text;
        if (!from || !message) {
            (0, utils_1.ok)(res, { error: 'Missing From/Body' }, 400);
            return;
        }
        await (0, smsCommands_1.handleInboundSms)(String(from), String(message));
        (0, utils_1.ok)(res, { ok: true });
    }));
    api.get('/sms/logs', middleware_1.auth, (0, middleware_1.roles)('admin'), (0, utils_1.wrap)(async (_req, res) => {
        const { query } = require('./db');
        (0, utils_1.ok)(res, await query('SELECT * FROM sms_logs ORDER BY id DESC LIMIT 100'));
    }));
    app.use('/api', api);
}
//# sourceMappingURL=routes.js.map