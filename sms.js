"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendSms = sendSms;
exports.logInboundSms = logInboundSms;
const config_1 = require("./config");
const db_1 = require("./db");
let twilioClient = null;
function safeLogMessage(message) {
    return String(message || '').replace(/(verification code is\s+)\d{6}/i, '$1******');
}
function getTwilio() {
    if (!twilioClient) {
        const Twilio = require('twilio');
        twilioClient = new Twilio(config_1.config.twilio.sid, config_1.config.twilio.token);
    }
    return twilioClient;
}
async function sendSms(phone, message) {
    const provider = config_1.config.smsProvider;
    let status = 'sent';
    try {
        if (provider === 'twilio') {
            if (!config_1.config.twilio.sid || !config_1.config.twilio.token || !config_1.config.twilio.from) {
                throw new Error('Twilio credentials are incomplete');
            }
            await getTwilio().messages.create({
                body: message,
                from: config_1.config.twilio.from,
                to: phone,
            });
        }
        else {
            console.log(`[sms:${provider}] -> ${phone}: ${safeLogMessage(message)}`);
        }
    }
    catch (err) {
        status = 'failed';
        console.error(`[sms] failed to ${phone}:`, err.message);
    }
    await (0, db_1.query)('INSERT INTO sms_logs(phone, direction, message, status, provider) VALUES($1,$2,$3,$4,$5)', [phone, 'out', safeLogMessage(message), status, provider]);
    return status === 'sent';
}
async function logInboundSms(phone, message) {
    await (0, db_1.query)('INSERT INTO sms_logs(phone, direction, message, status, provider) VALUES($1,$2,$3,$4,$5)', [phone, 'in', message, 'received', config_1.config.smsProvider]);
}
//# sourceMappingURL=sms.js.map