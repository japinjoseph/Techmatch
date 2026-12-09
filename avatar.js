"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.saveImage = saveImage;
exports.saveAvatar = saveAvatar;
exports.removeAvatar = removeAvatar;
const crypto_1 = __importDefault(require("crypto"));
const promises_1 = require("fs/promises");
const path_1 = __importDefault(require("path"));
const media_1 = require("./media");
const utils_1 = require("./utils");
const MIME_EXTENSIONS = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
};
const MAX_BYTES = 8_000_000;
function uploadsDir() {
    return path_1.default.join(__dirname, '..', 'public', 'uploads');
}
async function saveImage(prefix, dataUrl, maxBytes = MAX_BYTES) {
    const match = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(dataUrl || '').trim());
    if (!match) {
        throw new utils_1.AppError(400, 'Picture must be a JPEG, PNG, WebP or GIF image');
    }
    const bytes = Buffer.from(match[2], 'base64');
    const limit = maxBytes || MAX_BYTES;
    if (!bytes.length || bytes.length > limit) {
        throw new utils_1.AppError(400, `Picture must be smaller than ${Math.round(limit / 1_000_000 * 10) / 10} MB`);
    }
    const directory = uploadsDir();
    await (0, promises_1.mkdir)(directory, { recursive: true });
    const safePrefix = String(prefix).replace(/[^A-Za-z0-9-]/g, '').slice(0, 60) || 'image';
    const filename = `${safePrefix}-${crypto_1.default.randomUUID()}.${MIME_EXTENSIONS[match[1]]}`;
    await (0, promises_1.writeFile)(path_1.default.join(directory, filename), bytes);
    return `/uploads/${filename}`;
}
async function saveAvatar(userId, dataUrl) {
    return saveImage(userId, dataUrl);
}
async function removeAvatar(avatarUrl) {
    await (0, media_1.removeMediaFile)(avatarUrl);
}
//# sourceMappingURL=avatar.js.map