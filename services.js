"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.requestOtp = requestOtp;
exports.verifyOtp = verifyOtp;
exports.register = register;
exports.loginWithPassword = loginWithPassword;
exports.changePassword = changePassword;
exports.requestPasswordReset = requestPasswordReset;
exports.loginWithResetCode = loginWithResetCode;
exports.resetPasswordWithCode = resetPasswordWithCode;
exports.me = me;
exports.updateMyProfile = updateMyProfile;
exports.getProfile = getProfile;
exports.getTechnicianProfile = getTechnicianProfile;
exports.getPublicProfile = getPublicProfile;
exports.listTechnicians = listTechnicians;
exports.upsertProfile = upsertProfile;
exports.setAvailability = setAvailability;
exports.createRequest = createRequest;
exports.getRequest = getRequest;
exports.getRequestForUser = getRequestForUser;
exports.updateRequest = updateRequest;
exports.deleteRequest = deleteRequest;
exports.listRequestComments = listRequestComments;
exports.addRequestComment = addRequestComment;
exports.listRequests = listRequests;
exports.updateRequestStatus = updateRequestStatus;
exports.enrichBid = enrichBid;
exports.listBids = listBids;
exports.placeBid = placeBid;
exports.getBid = getBid;
exports.acceptBid = acceptBid;
exports.rejectBid = rejectBid;
exports.withdrawBid = withdrawBid;
exports.listInspections = listInspections;
exports.completeInspection = completeInspection;
exports.listJobs = listJobs;
exports.getJob = getJob;
exports.getJobForUser = getJobForUser;
exports.updateJobStatus = updateJobStatus;
exports.createReview = createReview;
exports.listReviews = listReviews;
exports.registerDevice = registerDevice;
exports.heartbeat = heartbeat;
exports.listNotifications = listNotifications;
exports.markNotificationRead = markNotificationRead;
exports.sendMessage = sendMessage;
exports.listMessages = listMessages;
exports.listConversations = listConversations;
exports.markMessageRead = markMessageRead;
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const crypto_1 = require("crypto");
const authz_1 = require("./authz");
const avatar_1 = require("./avatar");
const config_1 = require("./config");
const media_1 = require("./media");
const db_1 = require("./db");
const notify_1 = require("./notify");
const sms_1 = require("./sms");
const socket_1 = require("./socket");
const utils_1 = require("./utils");
const CATEGORIES = ['electrical', 'plumbing', 'appliance', 'other'];
const EDITABLE_REQUEST_STATUSES = ['open', 'bidding', 'inspection'];
const DELETABLE_REQUEST_STATUSES = [...EDITABLE_REQUEST_STATUSES, 'cancelled'];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_MESSAGE_LENGTH = 50000;
function skillList(value) {
    if (Array.isArray(value))
        return value.map(String);
    if (typeof value !== 'string')
        return [];
    const inner = value.replace(/^\{/, '').replace(/\}$/, '');
    if (!inner)
        return [];
    return inner.split(',').map((item) => item.trim().replace(/^"/, '').replace(/"$/, ''));
}
function cleanText(value, max) {
    return String(value ?? '').trim().slice(0, max);
}
function safeUser(user) {
    const { password_hash, ...rest } = user;
    return { ...rest, has_password: !!password_hash };
}
function otpHash(phone, code) {
    return (0, crypto_1.createHmac)('sha256', config_1.config.otpSecret).update(`${phone}:${code}`).digest('hex');
}
function otpRole(value) {
    return value === 'technician' ? 'technician' : 'homeowner';
}
async function requestOtp(input) {
    const phone = cleanText(input?.phone, 40);
    const name = cleanText(input?.name, 120);
    const role = otpRole(input?.role);
    const address = cleanText(input?.address, 160);
    if (!phone)
        throw new utils_1.AppError(400, 'Mobile number is required');
    const existing = await (0, db_1.one)('SELECT locked_until FROM otp_codes WHERE phone = $1', [phone]);
    if (existing?.locked_until && new Date(existing.locked_until).getTime() > Date.now()) {
        throw new utils_1.AppError(429, 'Too many wrong codes. Try again later.');
    }
    if (!(await (0, utils_1.consumeRateLimit)('otp:' + phone, 5, 10 * 60_000))) {
        throw new utils_1.AppError(429, 'Too many verification requests. Try again later.');
    }
    const code = String((0, crypto_1.randomInt)(100000, 1000000));
    await (0, db_1.query)(`INSERT INTO otp_codes(phone, code, expires_at, attempts, name, address, role, locked_until)
     VALUES($1,$2,now() + interval '5 minutes',0,$3,$4,$5,NULL)
     ON CONFLICT (phone) DO UPDATE SET
       code = EXCLUDED.code,
       expires_at = EXCLUDED.expires_at,
       name = EXCLUDED.name,
       address = EXCLUDED.address,
       role = EXCLUDED.role,
       locked_until = NULL`, [phone, otpHash(phone, code), name, address, role]);
    await (0, sms_1.sendSms)(phone, `Your TechMatch verification code is ${code}.`);
    return { phone, code: config_1.config.exposeDevOtp ? code : undefined };
}
async function verifyOtp(phoneInput, codeInput) {
    const phone = cleanText(phoneInput, 40);
    const code = cleanText(codeInput, 20);
    const otp = await (0, db_1.one)('SELECT * FROM otp_codes WHERE phone = $1', [phone]);
    const locked = otp?.locked_until && new Date(otp.locked_until).getTime() > Date.now();
    if (!otp || locked || new Date(otp.expires_at).getTime() < Date.now()) {
        throw new utils_1.AppError(400, 'Code expired. Please request a new one.');
    }
    if (!(0, utils_1.safeEqualHex)(otp.code, otpHash(phone, code))) {
        const attempts = Number(otp.attempts || 0) + 1;
        const lockSql = attempts >= 5 ? `, locked_until = now() + interval '15 minutes'` : '';
        await (0, db_1.query)(`UPDATE otp_codes SET attempts = $2${lockSql} WHERE phone = $1`, [phone, attempts]);
        throw new utils_1.AppError(400, 'Wrong code');
    }
    await (0, db_1.query)('DELETE FROM otp_codes WHERE phone = $1', [phone]);
    return findOrCreateUser(phone, otp.name, otp.role, otp.address);
}
async function findOrCreateUser(phone, name, role, address) {
    let user = await (0, db_1.one)('SELECT * FROM users WHERE phone = $1', [phone]);
    if (!user) {
        if (!name)
            throw new utils_1.AppError(400, 'Name is required for a new account');
        const chosenRole = role === 'technician' ? 'technician' : 'homeowner';
        user = await (0, db_1.one)('INSERT INTO users(id, phone, name, role, address) VALUES($1,$2,$3,$4,$5) RETURNING *', [(0, utils_1.newId)(), phone, name, chosenRole, cleanText(address, 160)]);
        if (chosenRole === 'technician') {
            await (0, db_1.query)('INSERT INTO technicians(user_id, skills) VALUES($1,$2) ON CONFLICT DO NOTHING', [user.id, []]);
        }
    }
    return { token: (0, utils_1.signToken)(user), user: safeUser(user) };
}
async function register(input) {
    const phone = cleanText(input?.phone, 40);
    const name = cleanText(input?.name, 120);
    const password = String(input?.password ?? '');
    const role = cleanText(input?.role, 20);
    const address = cleanText(input?.address, 160);
    if (!phone)
        throw new utils_1.AppError(400, 'Mobile number is required');
    if (!name)
        throw new utils_1.AppError(400, 'Name is required');
    if (role !== 'homeowner' && role !== 'technician')
        throw new utils_1.AppError(400, 'Invalid account type');
    if (password.length < 8)
        throw new utils_1.AppError(400, 'Password must be at least 8 characters');
    if (password.length > 128)
        throw new utils_1.AppError(400, 'Password is too long');
    const existing = await (0, db_1.one)('SELECT id FROM users WHERE phone = $1', [phone]);
    if (existing)
        throw new utils_1.AppError(409, 'An account with this mobile number already exists');
    const passwordHash = await bcryptjs_1.default.hash(password, 10);
    try {
        const user = await (0, db_1.tx)(async (db) => {
            const rows = await db.query('INSERT INTO users(id, phone, name, role, password_hash, address) VALUES($1,$2,$3,$4,$5,$6) RETURNING *', [(0, utils_1.newId)(), phone, name, role, passwordHash, address]);
            const created = rows.rows[0];
            if (role === 'technician') {
                await db.query('INSERT INTO technicians(user_id, skills) VALUES($1,$2) ON CONFLICT DO NOTHING', [created.id, []]);
            }
            return created;
        });
        return { token: (0, utils_1.signToken)(user), user: safeUser(user) };
    }
    catch (err) {
        const message = String(err?.message || err);
        if (err?.code === '23505' || /duplicate key|unique constraint/i.test(message)) {
            throw new utils_1.AppError(409, 'An account with this mobile number already exists');
        }
        throw err;
    }
}
async function loginWithPassword(phone, password) {
    const user = await (0, db_1.one)('SELECT * FROM users WHERE phone = $1', [phone]);
    if (!user || !user.password_hash || !(await bcryptjs_1.default.compare(password, user.password_hash))) {
        throw new utils_1.AppError(401, 'Invalid mobile number or password');
    }
    return { token: (0, utils_1.signToken)(user), user: safeUser(user) };
}
async function changePassword(userId, input) {
    const user = await (0, db_1.one)('SELECT * FROM users WHERE id = $1', [userId]);
    if (!user)
        throw new utils_1.AppError(404, 'User not found');
    const next = String(input.new_password ?? input.password ?? '');
    if (next.length < 8)
        throw new utils_1.AppError(400, 'Password must be at least 8 characters');
    if (next.length > 128)
        throw new utils_1.AppError(400, 'Password is too long');
    if (user.password_hash) {
        if (!(await bcryptjs_1.default.compare(String(input.current_password || ''), user.password_hash))) {
            throw new utils_1.AppError(400, 'Current password is incorrect');
        }
    }
    const nextHash = await bcryptjs_1.default.hash(next, 10);
    await (0, db_1.query)('UPDATE users SET password_hash = $1 WHERE id = $2', [nextHash, userId]);
    return { ok: true, has_password: true };
}
async function requestPasswordReset(input) {
    const phone = cleanText(input?.phone, 40);
    if (!phone)
        throw new utils_1.AppError(400, 'Mobile number is required');
    const user = await (0, db_1.one)('SELECT id FROM users WHERE phone = $1', [phone]);
    if (!user)
        return { phone, ok: true };
    const locked = await (0, db_1.one)('SELECT locked_until FROM password_reset_codes WHERE phone = $1', [phone]);
    if (locked?.locked_until && new Date(locked.locked_until).getTime() > Date.now()) {
        throw new utils_1.AppError(429, 'Too many wrong codes. Try again later.');
    }
    if (!(await (0, utils_1.consumeRateLimit)('password-reset:' + phone, 5, 10 * 60_000))) {
        throw new utils_1.AppError(429, 'Too many reset requests. Try again later.');
    }
    const code = String((0, crypto_1.randomInt)(100000, 1000000));
    await (0, db_1.query)(`INSERT INTO password_reset_codes(phone, code, expires_at, attempts, locked_until)
     VALUES($1,$2,now() + interval '5 minutes',0,NULL)
     ON CONFLICT (phone) DO UPDATE SET
       code = EXCLUDED.code,
       expires_at = EXCLUDED.expires_at,
       attempts = 0,
       locked_until = NULL`, [phone, passwordResetHash(phone, code)]);
    await (0, sms_1.sendSms)(phone, `Your TechMatch password reset code is ${code}.`);
    return { phone, ok: true, code: config_1.config.exposeDevOtp ? code : undefined };
}
async function assertResetCode(phone, code) {
    const row = await (0, db_1.one)('SELECT * FROM password_reset_codes WHERE phone = $1', [phone]);
    const locked = row?.locked_until && new Date(row.locked_until).getTime() > Date.now();
    if (!row || locked || new Date(row.expires_at).getTime() < Date.now()) {
        throw new utils_1.AppError(400, 'Code expired. Please request a new one.');
    }
    if (!(0, utils_1.safeEqualHex)(row.code, passwordResetHash(phone, code))) {
        const attempts = Number(row.attempts || 0) + 1;
        const lockSql = attempts >= 5 ? `, locked_until = now() + interval '15 minutes'` : '';
        await (0, db_1.query)(`UPDATE password_reset_codes SET attempts = $2${lockSql} WHERE phone = $1`, [phone, attempts]);
        throw new utils_1.AppError(400, 'Wrong code');
    }
}
async function loginWithResetCode(phoneInput, codeInput) {
    const phone = cleanText(phoneInput, 40);
    const code = cleanText(codeInput, 20);
    if (!phone || !code)
        throw new utils_1.AppError(400, 'Mobile number and verification code are required');
    await assertResetCode(phone, code);
    const user = await (0, db_1.one)('SELECT * FROM users WHERE phone = $1', [phone]);
    if (!user)
        throw new utils_1.AppError(404, 'Account not found');
    await (0, db_1.query)('DELETE FROM password_reset_codes WHERE phone = $1', [phone]);
    return { token: (0, utils_1.signToken)(user), user: safeUser(user), ok: true };
}
async function resetPasswordWithCode(input) {
    const phone = cleanText(input?.phone, 40);
    const code = cleanText(input?.code, 20);
    const next = String(input?.new_password ?? '');
    if (!phone || !code)
        throw new utils_1.AppError(400, 'Mobile number and verification code are required');
    if (next.length < 8)
        throw new utils_1.AppError(400, 'Password must be at least 8 characters');
    if (next.length > 128)
        throw new utils_1.AppError(400, 'Password is too long');
    await assertResetCode(phone, code);
    const user = await (0, db_1.one)('SELECT * FROM users WHERE phone = $1', [phone]);
    if (!user)
        throw new utils_1.AppError(404, 'Account not found');
    const passwordHash = await bcryptjs_1.default.hash(next, 10);
    await (0, db_1.query)('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, user.id]);
    await (0, db_1.query)('DELETE FROM password_reset_codes WHERE phone = $1', [phone]);
    const updated = { ...user, password_hash: passwordHash };
    return { token: (0, utils_1.signToken)(updated), user: safeUser(updated), ok: true };
}
function passwordResetHash(phone, code) {
    return (0, crypto_1.createHmac)('sha256', config_1.config.otpSecret).update(`password-reset:${phone}:${code}`).digest('hex');
}
async function me(userId) {
    const user = await (0, db_1.one)('SELECT * FROM users WHERE id = $1', [userId]);
    if (!user)
        throw new utils_1.AppError(404, 'User not found');
    const technician = user.role === 'technician'
        ? await (0, db_1.one)('SELECT * FROM technicians WHERE user_id = $1', [userId])
        : null;
    return { ...safeUser(user), technician: technician ? { ...technician, skills: skillList(technician.skills) } : null };
}
async function updateMyProfile(userId, input) {
    const current = await (0, db_1.one)('SELECT * FROM users WHERE id = $1', [userId]);
    if (!current)
        throw new utils_1.AppError(404, 'User not found');
    const phone = input.phone === undefined ? current.phone : cleanText(input.phone, 40);
    if (!phone)
        throw new utils_1.AppError(400, 'Contact number cannot be empty');
    if (phone !== current.phone) {
        const duplicate = await (0, db_1.one)('SELECT id FROM users WHERE phone = $1 AND id <> $2', [phone, userId]);
        if (duplicate)
            throw new utils_1.AppError(409, 'An account with this contact number already exists');
    }
    const name = input.name === undefined ? current.name : cleanText(input.name, 80);
    if (!name)
        throw new utils_1.AppError(400, 'Name cannot be empty');
    const bio = input.bio === undefined ? current.bio : cleanText(input.bio, 1000);
    const address = input.address === undefined ? current.address : cleanText(input.address, 160);
    const smsEnabled = input.sms_enabled === undefined ? current.sms_enabled : !!input.sms_enabled;
    const smsNumber = input.sms_number === undefined ? current.sms_number : cleanText(input.sms_number, 32);
    const smsGateway = input.sms_gateway === undefined ? current.sms_gateway : cleanText(input.sms_gateway, 32);
    let avatarUrl = current.avatar_url;
    let uploaded = '';
    if (typeof input.avatar_data_url === 'string' && input.avatar_data_url) {
        uploaded = await (0, avatar_1.saveAvatar)(userId, input.avatar_data_url);
        avatarUrl = uploaded;
    }
    else if (input.avatar_url === '') {
        avatarUrl = '';
    }
    try {
        await (0, db_1.one)(`UPDATE users SET name = $1, bio = $2, address = $3, avatar_url = $4, sms_enabled = $5,
         sms_number = $6, sms_gateway = $7, phone = $8 WHERE id = $9 RETURNING *`, [name, bio, address, avatarUrl, smsEnabled, smsNumber, smsGateway, phone, userId]);
    }
    catch (error) {
        await (0, avatar_1.removeAvatar)(uploaded).catch(() => { });
        throw error;
    }
    if (avatarUrl !== current.avatar_url)
        await (0, avatar_1.removeAvatar)(current.avatar_url).catch(() => { });
    if (current.role === 'technician' &&
        (input.skills !== undefined ||
            input.address !== undefined ||
            input.is_available !== undefined ||
            input.bio !== undefined)) {
        const tech = await (0, db_1.one)('SELECT * FROM technicians WHERE user_id = $1', [userId]);
        if (tech) {
            await (0, db_1.query)(`UPDATE technicians SET skills = $1, bio = $2, address = $3, is_available = $4
         WHERE user_id = $5`, [
                input.skills !== undefined ? skillList(input.skills) : tech.skills,
                bio,
                address,
                input.is_available === undefined ? tech.is_available : !!input.is_available,
                userId,
            ]);
        }
    }
    return me(userId);
}
async function getProfile(userId) {
    const profile = await (0, db_1.one)(`SELECT t.*, u.name, u.phone, u.avatar_url, u.address AS user_address FROM technicians t
     JOIN users u ON u.id = t.user_id WHERE t.user_id = $1`, [userId]);
    if (!profile)
        return null;
    return { ...profile, skills: skillList(profile.skills), address: profile.address || profile.user_address };
}
async function getTechnicianProfile(userId) {
    const technician = await getProfile(userId);
    if (!technician)
        throw new utils_1.AppError(404, 'Technician not found');
    const reviews = await listReviews(userId);
    return { ...technician, reviews };
}
async function getPublicProfile(userId) {
    const user = await (0, db_1.one)(`SELECT id, name, role, bio, address, avatar_url, created_at FROM users WHERE id = $1`, [userId]);
    if (!user)
        throw new utils_1.AppError(404, 'User not found');
    if (user.role !== 'technician')
        return { ...user, technician: null };
    const technician = await getTechnicianProfile(userId);
    const { phone, user_address, ...publicTechnician } = technician;
    return { ...user, technician: publicTechnician };
}
async function listTechnicians(skill, search) {
    const rows = await (0, db_1.query)(`SELECT t.*, u.name, u.phone, u.avatar_url, u.address AS user_address FROM technicians t
     JOIN users u ON u.id = t.user_id
     WHERE t.is_available = true
     ORDER BY t.verification_status DESC, t.rating DESC`);
    const term = (search || '').toLowerCase();
    return rows.filter((row) => {
        const skills = skillList(row.skills);
        const matchesSkill = !skill || skills.includes(skill) || skills.includes('other');
        const matchesSearch = !term ||
            String(row.name || '').toLowerCase().includes(term) ||
            String(row.bio || '').toLowerCase().includes(term) ||
            String(row.address || row.user_address || '').toLowerCase().includes(term);
        return matchesSkill && matchesSearch;
    }).map((row) => ({ ...row, skills: skillList(row.skills), address: row.address || row.user_address }));
}
async function upsertProfile(userId, input) {
    const skills = Array.isArray(input.skills)
        ? input.skills.filter((s) => typeof s === 'string')
        : [];
    await (0, db_1.one)(`INSERT INTO technicians(user_id, skills, bio, address, lat, lng, credentials, is_available)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (user_id) DO UPDATE SET
       skills = EXCLUDED.skills, bio = EXCLUDED.bio, address = EXCLUDED.address,
       lat = EXCLUDED.lat, lng = EXCLUDED.lng, credentials = EXCLUDED.credentials,
       is_available = EXCLUDED.is_available`, [
        userId,
        skills,
        input.bio || '',
        input.address || '',
        input.lat ?? null,
        input.lng ?? null,
        JSON.stringify(input.credentials || []),
        input.is_available !== false,
    ]);
    if (input.address !== undefined) {
        await (0, db_1.query)('UPDATE users SET address = $1 WHERE id = $2', [input.address || '', userId]);
    }
    return getProfile(userId);
}
async function setAvailability(userId, available) {
    return (0, db_1.one)('UPDATE technicians SET is_available = $2 WHERE user_id = $1 RETURNING *', [userId, available]);
}
function validateCategory(category) {
    if (!CATEGORIES.includes(category))
        throw new utils_1.AppError(400, 'Invalid category');
}
async function requireOwnedRequest(id, userId, role, allowedStatuses) {
    if (!UUID_PATTERN.test(String(id || '')))
        throw new utils_1.AppError(400, 'Invalid request id');
    const row = await getRequest(id);
    if (row.homeowner_id !== userId && role !== 'admin')
        throw new utils_1.AppError(403, 'Not your request');
    if (!allowedStatuses.includes(row.status))
        throw new utils_1.AppError(409, 'This request can no longer be changed');
    return row;
}
function imageDataUrlMime(value) {
    const match = /^data:(image\/(?:jpeg|png|webp|gif));base64,/i.exec(value);
    return match ? match[1].toLowerCase() : 'image/jpeg';
}
function decodeVideoDataUrl(value) {
    const match = /^data:(video\/(?:mp4|webm|quicktime));base64,([A-Za-z0-9+/=\s]+)$/i.exec(value);
    if (!match)
        return null;
    return { mime: match[1].toLowerCase(), bytes: Buffer.from(match[2].replace(/\s/g, ''), 'base64') };
}
async function saveRequestMedia(id, input) {
    const files = Array.isArray(input.photoFiles) ? input.photoFiles : [];
    const dataUrls = Array.isArray(input.photo_data_urls)
        ? input.photo_data_urls.filter((item) => typeof item === 'string' && item)
        : typeof input.photo_data_url === 'string' && input.photo_data_url
            ? [input.photo_data_url]
            : [];
    const photoSources = [...files, ...dataUrls];
    if (photoSources.length > 5)
        throw new utils_1.AppError(400, 'You can attach up to 5 photos');
    const photos = [];
    for (let index = 0; index < photoSources.length; index += 1) {
        const source = photoSources[index];
        if (typeof source === 'string') {
            photos.push({
                url: await (0, avatar_1.saveImage)(`request-${id}-${index}`, source, 12_000_000),
                mime: imageDataUrlMime(source),
                size: 0,
                durationSec: 0,
            });
        }
        else {
            photos.push(await (0, media_1.saveUploadedFile)(`request-${id}-${index}`, source, 'image', 12_000_000));
        }
    }
    let video = null;
    if (input.videoFile) {
        video = await (0, media_1.saveUploadedFile)(`request-${id}-video`, input.videoFile, 'video', 30_000_000);
    }
    else if (typeof input.video_data_url === 'string' && input.video_data_url) {
        const decoded = decodeVideoDataUrl(input.video_data_url);
        if (!decoded)
            throw new utils_1.AppError(400, 'Use an MP4, WebM or MOV video');
        video = await (0, media_1.saveUploadedFile)(`request-${id}-video`, {
            buffer: decoded.bytes,
            mimetype: decoded.mime,
            size: decoded.bytes.length,
        }, 'video', 30_000_000);
    }
    return { photos, video };
}
async function persistRequestMedia(id, media) {
    await (0, db_1.query)('DELETE FROM service_request_media WHERE request_id = $1', [id]);
    let sortOrder = 0;
    for (const photo of media.photos) {
        await (0, db_1.query)(`INSERT INTO service_request_media
        (id, request_id, kind, url, mime, size_bytes, duration_sec, sort_order)
       VALUES($1,$2,'photo',$3,$4,$5,0,$6)`, [(0, utils_1.newId)(), id, photo.url, photo.mime, photo.size, sortOrder++]);
    }
    if (media.video) {
        await (0, db_1.query)(`INSERT INTO service_request_media
        (id, request_id, kind, url, mime, size_bytes, duration_sec, sort_order)
       VALUES($1,$2,'video',$3,$4,$5,$6,$7)`, [(0, utils_1.newId)(), id, media.video.url, media.video.mime, media.video.size, media.video.durationSec, sortOrder++]);
    }
}
async function removeSavedMedia(media) {
    for (const item of [...media.photos, ...(media.video ? [media.video] : [])]) {
        await (0, media_1.removeMediaFile)(item.url).catch(() => { });
    }
}
async function requestMediaRows(id) {
    return (0, db_1.query)(`SELECT id, request_id, kind, url, mime, size_bytes, duration_sec, sort_order
     FROM service_request_media WHERE request_id = $1 ORDER BY sort_order ASC`, [id]);
}
async function withRequestMedia(row) {
    if (!row)
        return null;
    const rows = await requestMediaRows(row.id);
    const photos = rows.filter((item) => item.kind === 'photo').map((item) => item.url);
    const videos = rows.filter((item) => item.kind === 'video');
    if (!rows.length) {
        if (row.photo_url)
            photos.push(row.photo_url);
        if (row.video_url) {
            videos.push({
                id: '',
                request_id: row.id,
                kind: 'video',
                url: row.video_url,
                mime: row.video_mime || '',
                size_bytes: Number(row.video_size_bytes || 0),
                duration_sec: Number(row.video_duration_sec || 0),
                sort_order: 0,
            });
        }
    }
    return {
        ...row,
        photo_urls: photos,
        videos,
        photo_url: photos[0] || '',
        video_url: videos[0]?.url || '',
        video_mime: videos[0]?.mime || '',
        video_size_bytes: videos[0]?.size_bytes || 0,
        video_duration_sec: videos[0]?.duration_sec || 0,
    };
}
async function createRequest(homeownerId, input) {
    validateCategory(input.category);
    if (input.budget_min !== undefined && input.budget_min !== null && input.budget_min !== '') {
        (0, utils_1.finiteNumber)(input.budget_min, 'budget_min');
    }
    if (input.budget_max !== undefined && input.budget_max !== null && input.budget_max !== '') {
        (0, utils_1.finiteNumber)(input.budget_max, 'budget_max');
    }
    const id = (0, utils_1.newId)();
    const media = await saveRequestMedia(id, input);
    let created;
    try {
        created = await (0, db_1.one)(`INSERT INTO service_requests
        (id, homeowner_id, category, title, description, address, lat, lng,
         budget_min, budget_max, needs_inspection, photo_url,
         video_url, video_mime, video_size_bytes, video_duration_sec)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`, [
            id,
            homeownerId,
            input.category,
            input.title,
            input.description || '',
            input.address || '',
            input.lat ?? null,
            input.lng ?? null,
            input.budget_min || null,
            input.budget_max || null,
            !!input.needs_inspection,
            media.photos[0]?.url || '',
            media.video?.url || '',
            media.video?.mime || '',
            media.video?.size || 0,
            media.video?.durationSec || 0,
        ]);
        await persistRequestMedia(id, media);
    }
    catch (error) {
        await removeSavedMedia(media);
        throw error;
    }
    const techs = await (0, db_1.query)('SELECT user_id, skills FROM technicians WHERE is_available = true LIMIT 100');
    for (const tech of techs) {
        const skills = skillList(tech.skills);
        if (!skills.includes(input.category) && !skills.includes('other'))
            continue;
        await (0, notify_1.notifyUser)(tech.user_id, 'New repair request nearby', `${created.title} (${created.category})`, { type: 'request', smsText: `TechMatch: New ${created.category} request - ${created.title}. Open app to bid.` });
    }
    return (await withRequestMedia(created));
}
async function getRequest(id) {
    const row = await (0, db_1.one)(`SELECT sr.*, u.name AS homeowner_name, u.avatar_url AS homeowner_avatar_url
     FROM service_requests sr JOIN users u ON u.id = sr.homeowner_id
     WHERE sr.id = $1`, [id]);
    if (!row)
        throw new utils_1.AppError(404, 'Request not found');
    return (await withRequestMedia(row));
}
async function getRequestForUser(id, actor) {
    await (0, authz_1.assertCanViewRequest)(actor, id);
    return getRequest(id);
}
async function updateRequest(id, userId, role, input) {
    const row = await requireOwnedRequest(id, userId, role, EDITABLE_REQUEST_STATUSES);
    const category = input.category === undefined ? row.category : input.category;
    validateCategory(category);
    const title = input.title === undefined ? row.title : String(input.title || '').trim();
    if (!title)
        throw new utils_1.AppError(400, 'Missing required field: title');
    if (title.length > 120)
        throw new utils_1.AppError(400, 'Title must be 120 characters or fewer');
    const description = input.description === undefined
        ? String(row.description || '')
        : String(input.description || '').trim();
    if (description.length > 5000)
        throw new utils_1.AppError(400, 'Details must be 5000 characters or fewer');
    const address = input.address === undefined ? String(row.address || '') : String(input.address || '').trim();
    const budgetValue = (value, fallback, label) => value === undefined ? fallback : (value === null || value === '' ? null : (0, utils_1.finiteNumber)(value, label));
    const budgetMin = budgetValue(input.budget_min, row.budget_min, 'budget_min');
    const budgetMax = budgetValue(input.budget_max, row.budget_max, 'budget_max');
    const needsInspection = input.needs_inspection === undefined ? row.needs_inspection : !!input.needs_inspection;
    const oldMedia = await requestMediaRows(row.id);
    const hasNewMedia = (Array.isArray(input.photoFiles) && input.photoFiles.length > 0) ||
        (Array.isArray(input.photo_data_urls) && input.photo_data_urls.length > 0) ||
        (typeof input.photo_data_url === 'string' && !!input.photo_data_url) ||
        !!input.videoFile ||
        (typeof input.video_data_url === 'string' && !!input.video_data_url);
    const nextMedia = hasNewMedia || input.remove_photo ? await saveRequestMedia(row.id, input) : null;
    const nextPhoto = nextMedia
        ? nextMedia.photos[0]?.url || ''
        : row.photo_url || '';
    const nextVideo = nextMedia
        ? nextMedia.video
        : row.video_url
            ? {
                url: row.video_url,
                mime: row.video_mime || '',
                size: Number(row.video_size_bytes || 0),
                durationSec: Number(row.video_duration_sec || 0),
            }
            : null;
    let updated;
    try {
        updated = await (0, db_1.one)(`UPDATE service_requests
       SET category=$1, title=$2, description=$3, address=$4,
           budget_min=$5, budget_max=$6, needs_inspection=$7,
           photo_url=$8, video_url=$9, video_mime=$10,
           video_size_bytes=$11, video_duration_sec=$12, updated_at=now()
       WHERE id=$13 RETURNING *`, [
            category,
            title,
            description,
            address,
            budgetMin,
            budgetMax,
            needsInspection,
            nextPhoto,
            nextVideo?.url || '',
            nextVideo?.mime || '',
            nextVideo?.size || 0,
            nextVideo?.durationSec || 0,
            row.id,
        ]);
        if (nextMedia)
            await persistRequestMedia(row.id, nextMedia);
    }
    catch (error) {
        if (nextMedia)
            await removeSavedMedia(nextMedia);
        throw error;
    }
    if (!updated)
        throw new utils_1.AppError(404, 'Request not found');
    if (nextMedia) {
        for (const old of oldMedia)
            await (0, media_1.removeMediaFile)(old.url).catch(() => { });
    }
    const result = (await withRequestMedia(updated));
    (0, socket_1.emitToRequest)(row.id, 'request:updated', result);
    return result;
}
async function deleteRequest(id, userId, role) {
    const row = await requireOwnedRequest(id, userId, role, DELETABLE_REQUEST_STATUSES);
    const job = await (0, db_1.one)('SELECT 1 FROM jobs WHERE request_id = $1', [row.id]);
    if (job)
        throw new utils_1.AppError(409, 'This request has a job and cannot be deleted');
    const oldMedia = await requestMediaRows(row.id);
    await (0, db_1.tx)(async (db) => {
        await db.query('DELETE FROM inspections WHERE request_id = $1', [row.id]);
        await db.query('DELETE FROM bids WHERE request_id = $1', [row.id]);
        await db.query('DELETE FROM request_comments WHERE request_id = $1', [row.id]);
        await db.query('DELETE FROM messages WHERE request_id = $1', [row.id]);
        await db.query('DELETE FROM service_request_media WHERE request_id = $1', [row.id]);
        const deleted = await db.query('DELETE FROM service_requests WHERE id = $1 RETURNING id', [row.id]);
        if (!deleted.rows.length)
            throw new utils_1.AppError(404, 'Request not found');
    });
    for (const item of oldMedia)
        await (0, media_1.removeMediaFile)(item.url).catch(() => { });
    await (0, avatar_1.removeAvatar)(row.photo_url).catch(() => { });
    await (0, media_1.removeMediaFile)(row.video_url).catch(() => { });
    (0, socket_1.emitToRequest)(row.id, 'request:deleted', { id: row.id });
    return { id: row.id };
}
async function listRequestComments(requestId, actor) {
    if (actor)
        await (0, authz_1.assertCanViewRequest)(actor, requestId);
    else
        await getRequest(requestId);
    return (0, db_1.query)(`SELECT c.*, u.name, u.avatar_url, CASE WHEN t.address = '' THEN u.address ELSE t.address END AS address,
            t.rating, t.completed_jobs, t.verification_status, t.is_available, t.skills, t.bio
     FROM request_comments c
     JOIN users u ON u.id = c.technician_id
     JOIN technicians t ON t.user_id = c.technician_id
     WHERE c.request_id = $1 ORDER BY c.created_at ASC`, [requestId]);
}
async function addRequestComment(requestId, technicianId, input) {
    const body = String(input.body || '').trim();
    if (!body)
        throw new utils_1.AppError(400, 'Comment cannot be empty');
    if (body.length > 1000)
        throw new utils_1.AppError(400, 'Comment is too long');
    await (0, authz_1.assertCanCommentOnRequest)({ id: technicianId, role: 'technician' }, requestId);
    const request = await getRequest(requestId);
    const inserted = await (0, db_1.one)(`INSERT INTO request_comments(id, request_id, technician_id, body)
     VALUES($1,$2,$3,$4) RETURNING id`, [(0, utils_1.newId)(), requestId, technicianId, body]);
    try {
        await (0, notify_1.notifyUser)(request.homeowner_id, 'Technician commented on your request', `${body.slice(0, 120)}`, { type: 'comment', smsText: `TechMatch: A technician commented on your request: ${body.slice(0, 100)}` });
    }
    catch (error) {
        console.error('[comment] notification failed:', error);
    }
    const comments = await listRequestComments(requestId);
    return comments.find((comment) => comment.id === inserted.id) || inserted;
}
async function listRequests(filters) {
    const params = [];
    const where = [];
    if (filters.role === 'admin') {
        where.push('true');
    }
    else if (filters.role === 'homeowner') {
        params.push(filters.userId);
        where.push(`sr.homeowner_id = $${params.length}`);
    }
    else {
        where.push(`sr.status IN ('open','inspection','bidding')`);
        params.push(filters.userId);
        where.push(`sr.id NOT IN (SELECT request_id FROM bids WHERE technician_id = $${params.length})`);
    }
    if (filters.status) {
        params.push(filters.status);
        where.push(`sr.status = $${params.length}`);
    }
    if (filters.category) {
        params.push(filters.category);
        where.push(`sr.category = $${params.length}`);
    }
    const rows = await (0, db_1.query)(`SELECT sr.*, h.name AS homeowner_name, h.avatar_url AS homeowner_avatar_url,
            COALESCE(cc.comment_count, 0) AS comment_count
     FROM service_requests sr
     JOIN users h ON h.id = sr.homeowner_id
     LEFT JOIN (SELECT request_id, COUNT(*) AS comment_count FROM request_comments GROUP BY request_id) cc
       ON cc.request_id = sr.id
     WHERE ${where.join(' AND ')} ORDER BY sr.created_at DESC`, params);
    return Promise.all(rows.map((row) => withRequestMedia(row)));
}
async function updateRequestStatus(id, status, userId, role) {
    const allowed = ['open', 'inspection', 'bidding', 'assigned', 'in_progress', 'completed', 'cancelled'];
    if (!allowed.includes(status))
        throw new utils_1.AppError(400, 'Invalid status');
    const updated = await (0, db_1.tx)(async (db) => {
        const rowRes = await db.query('SELECT homeowner_id FROM service_requests WHERE id = $1', [id]);
        const row = rowRes.rows[0];
        if (!row)
            throw new utils_1.AppError(404, 'Request not found');
        if (role !== 'admin' && row.homeowner_id !== userId)
            throw new utils_1.AppError(403, 'Not your request');
        const updatedRes = await db.query('UPDATE service_requests SET status = $2 WHERE id = $1 RETURNING *', [id, status]);
        return updatedRes.rows[0];
    });
    const result = (await withRequestMedia(updated));
    (0, socket_1.emitToRequest)(id, 'request:updated', result);
    return result;
}
async function enrichBid(bid) {
    const tech = await (0, db_1.one)(`SELECT u.id AS user_id, u.name, u.avatar_url, CASE WHEN t.address = '' THEN u.address ELSE t.address END AS address,
            t.rating, t.verification_status, t.completed_jobs, t.is_available, t.skills, t.bio
     FROM users u JOIN technicians t ON t.user_id = u.id WHERE u.id = $1`, [bid.technician_id]);
    return { ...bid, technician: tech };
}
async function listBids(filters, actor) {
    const params = [];
    const where = [];
    if (filters.requestId) {
        params.push(filters.requestId);
        where.push(`b.request_id = $${params.length}`);
    }
    if (filters.technicianId) {
        params.push(filters.technicianId);
        where.push(`b.technician_id = $${params.length}`);
    }
    if (actor && actor.role !== 'admin') {
        params.push(actor.id);
        where.push(`(sr.homeowner_id = $${params.length} OR b.technician_id = $${params.length})`);
    }
    const from = actor
        ? 'FROM bids b JOIN service_requests sr ON sr.id = b.request_id'
        : 'FROM bids b';
    const rows = await (0, db_1.query)(`SELECT b.* ${from} WHERE ${where.length ? where.join(' AND ') : 'true'} ORDER BY b.created_at DESC`, params);
    return Promise.all(rows.map(enrichBid));
}
async function placeBid(technicianId, input) {
    await (0, authz_1.assertCanBidRequest)({ id: technicianId, role: 'technician' }, input.request_id);
    const amount = (0, utils_1.finiteNumber)(input.amount, 'amount');
    const kind = input.kind === 'inspection' ? 'inspection' : 'quote';
    const note = String(input.note || '');
    const { request, bid } = await (0, db_1.tx)(async (db) => {
        const requestRes = await db.query('SELECT * FROM service_requests WHERE id = $1', [
            input.request_id,
        ]);
        const request = requestRes.rows[0];
        if (!request)
            throw new utils_1.AppError(404, 'Request not found');
        if (!['open', 'inspection', 'bidding'].includes(request.status)) {
            throw new utils_1.AppError(409, 'This request is no longer accepting bids');
        }
        const bidRes = await db.query(`INSERT INTO bids(id, request_id, technician_id, amount, note, kind, valid_until)
       VALUES($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (request_id, technician_id, kind) DO UPDATE SET
         amount = EXCLUDED.amount, note = EXCLUDED.note, status = 'pending',
         valid_until = EXCLUDED.valid_until, updated_at = now()
       RETURNING *`, [(0, utils_1.newId)(), request.id, technicianId, amount, note, kind, input.valid_until || null]);
        const bid = bidRes.rows[0];
        if (kind === 'inspection') {
            await db.query(`INSERT INTO inspections(id, request_id, bid_id, technician_id, scheduled_at, notes)
         VALUES($1,$2,$3,$4,$5,$6)`, [(0, utils_1.newId)(), request.id, bid.id, technicianId, input.scheduled_at || null, note]);
        }
        await db.query(`UPDATE service_requests SET status = 'bidding' WHERE id = $1 AND status = 'open'`, [request.id]);
        return { request, bid };
    });
    const enriched = await enrichBid(bid);
    (0, socket_1.emitToRequest)(request.id, 'bid:new', enriched);
    (0, socket_1.emitToUser)(request.homeowner_id, 'bid:new', enriched);
    await (0, notify_1.notifyUser)(request.homeowner_id, kind === 'inspection' ? 'Inspection offer received' : 'New bid received', `₱${amount.toFixed(2)} - ${note || 'TechMatch bid'}`, {
        type: 'bid',
        smsText: `TechMatch: ${kind === 'inspection' ? 'Inspection offer' : 'Bid'} ₱${amount.toFixed(2)} for "${request.title}". Reply ACCEPT ${bid.id}`,
    });
    return enriched;
}
async function getBid(id) {
    const bid = await (0, db_1.one)('SELECT * FROM bids WHERE id = $1', [id]);
    if (!bid)
        throw new utils_1.AppError(404, 'Bid not found');
    return bid;
}
async function acceptBid(bidId, homeownerId) {
    const result = await (0, db_1.tx)(async (db) => {
        const bidRes = await db.query('SELECT * FROM bids WHERE id = $1', [bidId]);
        const bid = bidRes.rows[0];
        if (!bid)
            throw new utils_1.AppError(404, 'Bid not found');
        if (bid.status !== 'pending')
            throw new utils_1.AppError(409, 'Bid is no longer available');
        const reqRes = await db.query('SELECT * FROM service_requests WHERE id = $1', [
            bid.request_id,
        ]);
        const request = reqRes.rows[0];
        if (!request || request.homeowner_id !== homeownerId) {
            throw new utils_1.AppError(403, 'Only the homeowner can accept this bid');
        }
        if (!['open', 'bidding', 'inspection'].includes(request.status)) {
            throw new utils_1.AppError(409, 'This request cannot accept a bid now');
        }
        await db.query(`UPDATE bids SET status = 'accepted' WHERE id = $1`, [bidId]);
        await db.query(`UPDATE bids SET status = 'rejected'
       WHERE request_id = $1 AND id <> $2 AND status = 'pending'`, [bid.request_id, bidId]);
        if (bid.kind === 'inspection') {
            await db.query(`UPDATE inspections SET bid_id = $1, status = 'scheduled'
         WHERE request_id = $2 AND technician_id = $3 AND status = 'scheduled'`, [bidId, bid.request_id, bid.technician_id]);
            await db.query(`UPDATE service_requests SET status = 'inspection' WHERE id = $1`, [
                bid.request_id,
            ]);
            const techRes = await db.query('SELECT name FROM users WHERE id = $1', [bid.technician_id]);
            return {
                bid,
                request,
                job: null,
                kind: 'inspection',
                technicianName: techRes.rows[0]?.name,
            };
        }
        const jobRes = await db.query(`INSERT INTO jobs(id, request_id, bid_id, homeowner_id, technician_id, amount)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING *`, [(0, utils_1.newId)(), bid.request_id, bid.id, homeownerId, bid.technician_id, bid.amount]);
        await db.query(`UPDATE service_requests SET status = 'assigned' WHERE id = $1`, [
            bid.request_id,
        ]);
        const techRes = await db.query('SELECT name FROM users WHERE id = $1', [bid.technician_id]);
        return {
            bid,
            request,
            job: jobRes.rows[0],
            kind: 'quote',
            technicianName: techRes.rows[0]?.name,
        };
    });
    if (result.kind === 'inspection') {
        await (0, notify_1.notifyUser)(result.bid.technician_id, 'Inspection approved', `Homeowner approved your inspection for "${result.request.title}".`, { type: 'inspection', smsText: `TechMatch: Inspection approved for "${result.request.title}".` });
    }
    else {
        await (0, notify_1.notifyUser)(result.bid.technician_id, 'You got the job!', `"${result.request.title}" assigned to you. Amount ₱${Number(result.bid.amount).toFixed(2)}.`, { type: 'job', smsText: `TechMatch: Job assigned "${result.request.title}" ₱${Number(result.bid.amount).toFixed(2)}.` });
        (0, socket_1.emitToUser)(result.bid.technician_id, 'job:created', result.job);
    }
    (0, socket_1.emitToRequest)(result.request.id, 'request:updated', {
        ...result.request,
        status: result.kind === 'inspection' ? 'inspection' : 'assigned',
    });
    (0, socket_1.emitToUser)(homeownerId, 'bid:accepted', result.bid);
    return {
        job: result.job,
        request: { ...result.request, status: result.kind === 'inspection' ? 'inspection' : 'assigned' },
        technician: result.technicianName,
    };
}
async function rejectBid(bidId, homeownerId) {
    const bid = await getBid(bidId);
    const request = await getRequest(bid.request_id);
    if (request.homeowner_id !== homeownerId)
        throw new utils_1.AppError(403, 'Not your request');
    const updated = await (0, db_1.one)(`UPDATE bids SET status = 'rejected' WHERE id = $1 AND status = 'pending' RETURNING *`, [bidId]);
    if (!updated)
        throw new utils_1.AppError(409, 'Bid cannot be rejected');
    await (0, notify_1.notifyUser)(bid.technician_id, 'Bid rejected', `Your bid for "${request.title}" was not selected.`, {
        type: 'bid',
        smsText: `TechMatch: Your bid for "${request.title}" was not selected.`,
    });
    return updated;
}
async function withdrawBid(bidId, technicianId) {
    const updated = await (0, db_1.one)(`UPDATE bids SET status = 'withdrawn' WHERE id = $1 AND technician_id = $2 AND status = 'pending' RETURNING *`, [bidId, technicianId]);
    if (!updated)
        throw new utils_1.AppError(404, 'Pending bid not found');
    return updated;
}
async function listInspections(requestId, technicianId, homeownerId, actor) {
    const params = [];
    const where = [];
    if (requestId) {
        params.push(requestId);
        where.push(`i.request_id = $${params.length}`);
    }
    if (technicianId) {
        params.push(technicianId);
        where.push(`i.technician_id = $${params.length}`);
    }
    if (homeownerId) {
        params.push(homeownerId);
        where.push(`i.request_id IN (SELECT id FROM service_requests WHERE homeowner_id = $${params.length})`);
    }
    if (actor && actor.role !== 'admin') {
        params.push(actor.id);
        where.push(`(sr.homeowner_id = $${params.length} OR i.technician_id = $${params.length})`);
    }
    const from = actor
        ? 'FROM inspections i JOIN service_requests sr ON sr.id = i.request_id'
        : 'FROM inspections i';
    return (0, db_1.query)(`SELECT i.* ${from} WHERE ${where.length ? where.join(' AND ') : 'true'} ORDER BY i.created_at DESC`, params);
}
async function completeInspection(inspectionId, technicianId, notes, finalAmount) {
    const amount = (0, utils_1.finiteNumber)(finalAmount, 'final_amount');
    const outcome = await (0, db_1.tx)(async (db) => {
        const inspectionRes = await db.query('SELECT * FROM inspections WHERE id = $1', [
            inspectionId,
        ]);
        const inspection = inspectionRes.rows[0];
        if (!inspection)
            throw new utils_1.AppError(404, 'Inspection not found');
        if (inspection.technician_id !== technicianId)
            throw new utils_1.AppError(403, 'Not your inspection');
        if (inspection.status !== 'scheduled')
            throw new utils_1.AppError(409, 'Inspection already completed');
        await db.query(`UPDATE inspections SET status = 'done', notes = $2, final_amount = $3 WHERE id = $1`, [inspectionId, notes || inspection.notes, amount]);
        const bidRes = await db.query(`INSERT INTO bids(id, request_id, technician_id, amount, note, kind, status)
       VALUES($1,$2,$3,$4,$5,'quote','pending')
       ON CONFLICT (request_id, technician_id, kind) DO UPDATE SET
         amount = EXCLUDED.amount, note = EXCLUDED.note, status = 'pending', updated_at = now()
       RETURNING *`, [
            (0, utils_1.newId)(),
            inspection.request_id,
            technicianId,
            amount,
            `Final quote after inspection. ${notes || ''}`,
        ]);
        await db.query(`UPDATE service_requests SET status = 'bidding' WHERE id = $1`, [
            inspection.request_id,
        ]);
        const requestRes = await db.query('SELECT homeowner_id FROM service_requests WHERE id = $1', [
            inspection.request_id,
        ]);
        return {
            bid: bidRes.rows[0],
            requestId: inspection.request_id,
            homeownerId: requestRes.rows[0]?.homeowner_id,
        };
    });
    const enriched = await enrichBid(outcome.bid);
    (0, socket_1.emitToRequest)(outcome.requestId, 'bid:new', enriched);
    await (0, notify_1.notifyUser)(outcome.homeownerId, 'Final quote ready', `Inspection done. Final quote ₱${amount.toFixed(2)}.`, {
        type: 'bid',
        smsText: `TechMatch: Inspection done. Final quote ₱${amount.toFixed(2)}. Reply ACCEPT ${outcome.bid.id}`,
    });
    return enriched;
}
async function listJobs(userId, role) {
    return (0, db_1.query)(`SELECT j.*, r.title, r.category, r.address, u.name AS other_party
     FROM jobs j
     JOIN service_requests r ON r.id = j.request_id
     JOIN users u ON u.id = CASE WHEN $2 = 'technician' THEN j.homeowner_id ELSE j.technician_id END
     WHERE ($2 = 'admin' OR j.homeowner_id = $1 OR j.technician_id = $1)
     ORDER BY j.created_at DESC`, [userId, role]);
}
async function getJob(id) {
    const job = await (0, db_1.one)('SELECT * FROM jobs WHERE id = $1', [id]);
    if (!job)
        throw new utils_1.AppError(404, 'Job not found');
    return job;
}
async function getJobForUser(id, actor) {
    await (0, authz_1.assertCanViewJob)(actor, id);
    return getJob(id);
}
async function updateJobStatus(jobId, userId, role, target) {
    const allowed = {
        in_progress: ['technician'],
        completed: ['technician'],
        cancelled: ['technician', 'homeowner'],
    };
    if (!allowed[target]?.includes(role))
        throw new utils_1.AppError(403, 'Cannot set that status');
    const outcome = await (0, db_1.tx)(async (db) => {
        const jobRes = await db.query('SELECT * FROM jobs WHERE id = $1', [jobId]);
        const job = jobRes.rows[0];
        if (!job)
            throw new utils_1.AppError(404, 'Job not found');
        if (role === 'technician' && job.technician_id !== userId) {
            throw new utils_1.AppError(403, 'Not your job');
        }
        if (role === 'homeowner' && job.homeowner_id !== userId) {
            throw new utils_1.AppError(403, 'Not your job');
        }
        if (job.status === target)
            return { job, updated: job, changed: false };
        if (job.status === 'completed' || job.status === 'cancelled') {
            throw new utils_1.AppError(409, 'Job is already closed');
        }
        const updatedRes = await db.query(`UPDATE jobs SET status = $2,
         started_at = CASE WHEN $2 = 'in_progress' THEN now() ELSE started_at END,
         completed_at = CASE WHEN $2 = 'completed' THEN now() ELSE completed_at END
       WHERE id = $1 RETURNING *`, [jobId, target]);
        await db.query('UPDATE service_requests SET status = $2 WHERE id = $1', [
            job.request_id,
            target === 'cancelled' ? 'cancelled' : target,
        ]);
        if (target === 'completed') {
            await db.query('UPDATE technicians SET completed_jobs = completed_jobs + 1 WHERE user_id = $1', [job.technician_id]);
        }
        return { job, updated: updatedRes.rows[0], changed: true };
    });
    if (!outcome.changed)
        return outcome.updated;
    const { job, updated } = outcome;
    const recipient = role === 'technician' ? job.homeowner_id : job.technician_id;
    const labels = {
        in_progress: 'Work started',
        completed: 'Work completed',
        cancelled: 'Job cancelled',
    };
    await (0, notify_1.notifyUser)(recipient, labels[target], `Job status: ${target}`, {
        type: 'job',
        smsText: `TechMatch: ${labels[target]} for job ${job.id}.`,
    });
    (0, socket_1.emitToRequest)(job.request_id, 'job:updated', updated);
    (0, socket_1.emitToUser)(job.homeowner_id, 'job:updated', updated);
    (0, socket_1.emitToUser)(job.technician_id, 'job:updated', updated);
    return updated;
}
async function createReview(reviewerId, input) {
    const job = await getJob(input.job_id);
    if (job.homeowner_id !== reviewerId)
        throw new utils_1.AppError(403, 'Not your job');
    if (job.status !== 'completed')
        throw new utils_1.AppError(409, 'You can only review a completed job');
    const sentiment = input.sentiment === 'good' || input.sentiment === 'poor' ? input.sentiment : null;
    const rating = sentiment ? (sentiment === 'good' ? 5 : 1) : Number(input.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        throw new utils_1.AppError(400, 'Rating must be 1 to 5');
    }
    const review = await (0, db_1.one)(`INSERT INTO reviews(id, job_id, reviewer_id, technician_id, rating, sentiment, comment)
     VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [(0, utils_1.newId)(), job.id, reviewerId, job.technician_id, rating, sentiment, input.comment || '']);
    const ratings = await (0, db_1.query)('SELECT rating FROM reviews WHERE technician_id = $1', [job.technician_id]);
    const ratingValue = ratings.length
        ? Math.round((ratings.reduce((sum, row) => sum + Number(row.rating), 0) / ratings.length) * 10) / 10
        : 0;
    await (0, db_1.query)('UPDATE technicians SET rating = $2 WHERE user_id = $1', [
        job.technician_id,
        ratingValue,
    ]);
    const label = sentiment === 'good' ? 'Good performance' : sentiment === 'poor' ? 'Poor performance' : `${rating} star`;
    await (0, notify_1.notifyUser)(job.technician_id, 'New review', `${label} from a homeowner.`, {
        type: 'review',
        smsText: `TechMatch: You received a ${label.toLowerCase()} review.`,
    });
    return review;
}
async function listReviews(technicianId) {
    return (0, db_1.query)(`SELECT r.*, u.name AS reviewer_name FROM reviews r
     JOIN users u ON u.id = r.reviewer_id
     WHERE r.technician_id = $1 ORDER BY r.created_at DESC`, [technicianId]);
}
async function registerDevice(userId, tokenInput) {
    const token = String(tokenInput ?? '').trim();
    if (!token || token.length > 4096)
        throw new utils_1.AppError(400, 'Invalid device token');
    const existing = await (0, db_1.one)('SELECT user_id FROM device_tokens WHERE token = $1', [token]);
    if (existing) {
        if (existing.user_id !== userId) {
            throw new utils_1.AppError(409, 'Device token belongs to another account');
        }
        return (0, db_1.one)('UPDATE device_tokens SET last_seen_at = now() WHERE token = $1 AND user_id = $2 RETURNING *', [token, userId]);
    }
    try {
        return await (0, db_1.one)('INSERT INTO device_tokens(id, user_id, token) VALUES($1,$2,$3) RETURNING *', [(0, utils_1.newId)(), userId, token]);
    }
    catch (err) {
        if (err?.code === '23505') {
            throw new utils_1.AppError(409, 'Device token belongs to another account');
        }
        throw err;
    }
}
async function heartbeat(userId) {
    await (0, db_1.query)('UPDATE device_tokens SET last_seen_at = now() WHERE user_id = $1', [userId]);
    return { ok: true };
}
async function listNotifications(userId, limit = 50) {
    return (0, db_1.query)('SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2', [userId, limit]);
}
async function markNotificationRead(id, userId) {
    return (0, db_1.one)('UPDATE notifications SET is_read = true WHERE id = $1 AND user_id = $2 RETURNING *', [id, userId]);
}
async function hasMessageThread(requestId, userA, userB) {
    return !!(await (0, db_1.one)(`SELECT 1 FROM messages
     WHERE request_id = $1
       AND ((sender_id = $2 AND receiver_id = $3) OR (sender_id = $3 AND receiver_id = $2))
     LIMIT 1`, [requestId, userA, userB]));
}
async function sendMessage(senderId, input) {
    const request = await getRequest(input.request_id);
    const body = String(input.body || '').trim();
    if (!body)
        throw new utils_1.AppError(400, 'Message cannot be empty');
    if (body.length > MAX_MESSAGE_LENGTH) {
        throw new utils_1.AppError(400, `Message is too long. Maximum ${MAX_MESSAGE_LENGTH} characters`);
    }
    const sender = await (0, db_1.one)('SELECT * FROM users WHERE id = $1', [senderId]);
    let receiverId = '';
    if (sender?.role === 'homeowner') {
        if (request.homeowner_id !== senderId)
            throw new utils_1.AppError(403, 'Not your request');
        if (input.technician_id) {
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(input.technician_id))) {
                throw new utils_1.AppError(403, 'You are not part of this conversation');
            }
            const linked = await (0, db_1.one)(`SELECT 1 FROM bids
         WHERE request_id = $1 AND technician_id = $2
           AND status <> $3 AND status <> $4`, [request.id, input.technician_id, 'rejected', 'withdrawn']);
            const existingThread = await hasMessageThread(request.id, senderId, String(input.technician_id));
            if (!linked && !existingThread)
                throw new utils_1.AppError(403, 'You are not part of this conversation');
            receiverId = input.technician_id;
        }
        else {
            const latestThread = await (0, db_1.one)(`SELECT CASE WHEN sender_id = $2 THEN receiver_id ELSE sender_id END AS technician_id
         FROM messages
         WHERE request_id = $1 AND (sender_id = $2 OR receiver_id = $2)
         ORDER BY created_at DESC LIMIT 1`, [request.id, senderId]);
            receiverId =
                (await (0, db_1.one)("SELECT technician_id FROM jobs WHERE request_id = $1 AND status <> 'cancelled' LIMIT 1", [request.id]))?.technician_id ||
                    (await (0, db_1.one)("SELECT technician_id FROM bids WHERE request_id = $1 AND status = 'accepted' LIMIT 1", [request.id]))?.technician_id ||
                    latestThread?.technician_id ||
                    '';
        }
    }
    else if (sender?.role === 'technician') {
        const bid = await (0, db_1.one)(`SELECT 1 FROM bids
       WHERE request_id = $1 AND technician_id = $2
         AND status NOT IN ('rejected','withdrawn')`, [request.id, senderId]);
        const existingThread = await hasMessageThread(request.id, senderId, request.homeowner_id);
        const openForInquiry = ['open', 'bidding', 'inspection'].includes(request.status);
        if (!bid && !existingThread && !openForInquiry) {
            throw new utils_1.AppError(403, 'You are not part of this conversation');
        }
        receiverId = request.homeowner_id;
    }
    else {
        throw new utils_1.AppError(403, 'You are not part of this conversation');
    }
    if (!receiverId || receiverId === senderId) {
        throw new utils_1.AppError(400, 'No technician is assigned to this request yet');
    }
    const receiver = await (0, db_1.one)('SELECT * FROM users WHERE id = $1', [receiverId]);
    if (!receiver)
        throw new utils_1.AppError(404, 'Recipient not found');
    const message = await (0, db_1.one)(`INSERT INTO messages(id, request_id, sender_id, receiver_id, body)
     VALUES($1,$2,$3,$4,$5) RETURNING *`, [(0, utils_1.newId)(), request.id, senderId, receiverId, body]);
    const enriched = {
        ...message,
        sender_name: sender?.name || '',
        sender_avatar_url: sender?.avatar_url || '',
        receiver_name: receiver.name,
        receiver_avatar_url: receiver.avatar_url || '',
        request_title: request.title,
    };
    (0, socket_1.emitToUser)(receiverId, 'message:new', enriched);
    (0, socket_1.emitToUser)(senderId, 'message:new', enriched);
    await (0, notify_1.notifyUser)(receiverId, `Message about ${request.title}`, body, {
        type: 'chat',
        smsText: `TechMatch message from ${sender?.name || 'a user'}: ${body.slice(0, 140)}`,
    });
    return enriched;
}
async function listMessages(userId, requestId) {
    const request = await getRequest(requestId);
    const me = await (0, db_1.one)('SELECT role FROM users WHERE id = $1', [userId]);
    const hasAnyMessages = await (0, db_1.one)('SELECT 1 FROM messages WHERE request_id = $1 LIMIT 1', [requestId]);
    const openForInquiry = me?.role === 'technician' &&
        !hasAnyMessages &&
        ['open', 'bidding', 'inspection'].includes(request.status);
    const allowed = request.homeowner_id === userId ||
        !!(await (0, db_1.one)('SELECT 1 FROM bids WHERE request_id = $1 AND technician_id = $2', [requestId, userId])) ||
        !!(await (0, db_1.one)('SELECT 1 FROM messages WHERE request_id = $1 AND (sender_id = $2 OR receiver_id = $2) LIMIT 1', [requestId, userId])) ||
        openForInquiry;
    if (!allowed)
        throw new utils_1.AppError(403, 'You are not part of this conversation');
    return (0, db_1.query)(`SELECT m.*, s.name AS sender_name, s.avatar_url AS sender_avatar_url,
            r.name AS receiver_name, r.avatar_url AS receiver_avatar_url
     FROM messages m
     JOIN users s ON s.id = m.sender_id
     JOIN users r ON r.id = m.receiver_id
     WHERE m.request_id = $1 AND (m.sender_id = $2 OR m.receiver_id = $2)
     ORDER BY m.created_at ASC`, [requestId, userId]);
}
function conversationKey(userId, row) {
    const otherId = row.sender_id === userId ? row.receiver_id : row.sender_id;
    return `${row.request_id}:${otherId}`;
}
async function listConversations(userId) {
    const rows = await (0, db_1.query)(`SELECT m.*, r.title AS request_title, s.name AS sender_name,
            s.avatar_url AS sender_avatar_url, t.name AS receiver_name,
            t.avatar_url AS receiver_avatar_url
     FROM messages m
     JOIN service_requests r ON r.id = m.request_id
     JOIN users s ON s.id = m.sender_id
     JOIN users t ON t.id = m.receiver_id
     WHERE m.sender_id = $1 OR m.receiver_id = $1
     ORDER BY m.created_at DESC`, [userId]);
    const latest = new Map();
    rows.forEach((row) => {
        const key = conversationKey(userId, row);
        if (!latest.has(key))
            latest.set(key, row);
    });
    const threads = Array.from(latest.entries()).map(([key, row]) => {
        const otherId = key.slice(key.indexOf(':') + 1);
        return {
            ...row,
            unread: rows.filter((m) => conversationKey(userId, m) === key && m.receiver_id === userId && !m.is_read).length,
            otherId,
        };
    });
    const me = await (0, db_1.one)('SELECT * FROM users WHERE id = $1', [userId]);
    const bids = await (0, db_1.query)(`SELECT b.request_id, b.technician_id, b.status, r.title AS request_title, r.homeowner_id,
            h.name AS homeowner_name, h.avatar_url AS homeowner_avatar_url,
            t.name AS technician_name, t.avatar_url AS technician_avatar_url
     FROM bids b
     JOIN service_requests r ON r.id = b.request_id
     JOIN users h ON h.id = r.homeowner_id
     JOIN users t ON t.id = b.technician_id
     WHERE b.technician_id = $1 OR r.homeowner_id = $1
     ORDER BY b.created_at DESC`, [userId]);
    bids.forEach((bid) => {
        if (bid.status === 'rejected' || bid.status === 'withdrawn')
            return;
        const homeowner = userId === bid.homeowner_id;
        const otherId = homeowner ? bid.technician_id : bid.homeowner_id;
        const otherName = homeowner ? bid.technician_name : bid.homeowner_name;
        const otherAvatar = homeowner ? bid.technician_avatar_url : bid.homeowner_avatar_url;
        const key = `${bid.request_id}:${otherId}`;
        if (threads.some((thread) => conversationKey(userId, thread) === key))
            return;
        threads.push({
            id: `thread-${bid.request_id}-${otherId}`,
            request_id: bid.request_id,
            sender_id: otherId,
            receiver_id: userId,
            sender_name: otherName,
            sender_avatar_url: otherAvatar,
            receiver_name: me?.name || '',
            receiver_avatar_url: me?.avatar_url || '',
            request_title: bid.request_title,
            body: '',
            created_at: '',
            unread: 0,
            otherId,
        });
    });
    return threads;
}
async function markMessageRead(id, userId) {
    return (0, db_1.one)('UPDATE messages SET is_read = true WHERE id = $1 AND receiver_id = $2 RETURNING *', [id, userId]);
}
//# sourceMappingURL=services.js.map