"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.config = void 0;
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
exports.config = {
    port: Number(process.env.PORT || 3000),
    databaseUrl: process.env.DATABASE_URL ||
        'postgres://techmatch:techmatch@localhost:5432/techmatch',
    jwtSecret: process.env.JWT_SECRET || 'dev-only-secret-change-me',
    otpSecret: process.env.OTP_SECRET || process.env.JWT_SECRET || 'dev-only-secret-change-me',
    exposeDevOtp: process.env.EXPOSE_DEV_OTP === '1' && process.env.NODE_ENV !== 'production',
    smsProvider: process.env.SMS_PROVIDER || 'log',
    twilio: {
        sid: process.env.TWILIO_ACCOUNT_SID || '',
        token: process.env.TWILIO_AUTH_TOKEN || '',
        from: process.env.TWILIO_FROM_NUMBER || '',
    },
    smsWebhookSecret: process.env.SMS_WEBHOOK_SECRET || '',
    publicBaseUrl: process.env.PUBLIC_BASE_URL || '',
    corsOrigins: (process.env.CORS_ORIGINS ||
        (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:3000'))
        .split(',')
        .map((origin) => origin.trim().replace(/\/$/, ''))
        .filter(Boolean),
    offlineAfterMinutes: Number(process.env.DEVICE_OFFLINE_AFTER_MIN || 2),
    pushFallbackAfterSec: Number(process.env.PUSH_FALLBACK_AFTER_SEC || 30),
    isProduction: process.env.NODE_ENV === 'production',
};
//# sourceMappingURL=config.js.map