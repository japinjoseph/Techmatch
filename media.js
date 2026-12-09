"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.videoMime = videoMime;
exports.mp4DurationSeconds = mp4DurationSeconds;
exports.saveUploadedFile = saveUploadedFile;
exports.removeMediaFile = removeMediaFile;
const crypto_1 = __importDefault(require("crypto"));
const promises_1 = require("fs/promises");
const path_1 = __importDefault(require("path"));
const utils_1 = require("./utils");
const EXTENSIONS = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
};
function uploadsDir() {
    return path_1.default.join(__dirname, '..', 'public', 'uploads');
}
function videoMime(mime) {
    return mime === 'video/mp4' || mime === 'video/webm' || mime === 'video/quicktime';
}
function mp4DurationSeconds(buffer) {
    const needle = Buffer.from('mvhd');
    let from = 0;
    while (from + 4 <= buffer.length) {
        const index = buffer.indexOf(needle, from);
        if (index < 0)
            return null;
        const version = buffer[index + 4];
        if (version === 0 && index + 24 <= buffer.length) {
            const timescale = buffer.readUInt32BE(index + 16);
            const duration = buffer.readUInt32BE(index + 20);
            if (timescale > 0)
                return duration / timescale;
        }
        if (version === 1 && index + 36 <= buffer.length) {
            const timescale = buffer.readUInt32BE(index + 24);
            const duration = Number(buffer.readBigUInt64BE(index + 28));
            if (timescale > 0)
                return duration / timescale;
        }
        from = index + 4;
    }
    return null;
}
async function saveUploadedFile(prefix, file, kind, maxBytes) {
    const mime = String(file?.mimetype || '');
    const extension = EXTENSIONS[mime];
    const isVideo = videoMime(mime);
    if (!extension || (kind === 'video') !== isVideo) {
        throw new utils_1.AppError(400, kind === 'video' ? 'Use an MP4, WebM or MOV video' : 'Picture must be a JPEG, PNG, WebP or GIF image');
    }
    const bytes = file?.buffer;
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > maxBytes) {
        throw new utils_1.AppError(400, `${kind === 'video' ? 'Video' : 'Picture'} must be smaller than ${Math.round(maxBytes / 1_000_000)} MB`);
    }
    let durationSec = 0;
    if (isVideo && (mime === 'video/mp4' || mime === 'video/quicktime')) {
        const detected = mp4DurationSeconds(bytes);
        if (detected !== null) {
            durationSec = Math.round(detected);
            if (detected > 61)
                throw new utils_1.AppError(400, 'Video must be 1 minute or less');
        }
    }
    const safePrefix = String(prefix).replace(/[^A-Za-z0-9-]/g, '').slice(0, 60) || 'media';
    const filename = `${safePrefix}-${crypto_1.default.randomUUID()}.${extension}`;
    await (0, promises_1.mkdir)(uploadsDir(), { recursive: true });
    await (0, promises_1.writeFile)(path_1.default.join(uploadsDir(), filename), bytes);
    return {
        url: `/uploads/${filename}`,
        mime,
        size: bytes.length,
        durationSec,
    };
}
async function removeMediaFile(url) {
    if (!url || !url.startsWith('/uploads/'))
        return;
    const filename = path_1.default.basename(url);
    if (!/^[A-Za-z0-9-]+\.(jpg|png|webp|gif|mp4|webm|mov)$/i.test(filename))
        return;
    await (0, promises_1.rm)(path_1.default.join(uploadsDir(), filename), { force: true });
}
//# sourceMappingURL=media.js.map