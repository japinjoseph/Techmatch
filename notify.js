"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.notifyUser = notifyUser;
const config_1 = require("./config");
const db_1 = require("./db");
const sms_1 = require("./sms");
const socket_1 = require("./socket");
const utils_1 = require("./utils");
async function notifyUser(userId, title, body, options = {}) {
    const inserted = await (0, db_1.one)(`INSERT INTO notifications(id, user_id, title, body, type)
     VALUES($1,$2,$3,$4,$5) RETURNING *`, [(0, utils_1.newId)(), userId, title, body, options.type || 'info']);
    (0, socket_1.emitToUser)(userId, 'notification', inserted);
    const user = await (0, db_1.one)('SELECT phone, sms_enabled, sms_number FROM users WHERE id = $1', [userId]);
    const device = await (0, db_1.one)(`SELECT token, last_seen_at FROM device_tokens
     WHERE user_id = $1 AND last_seen_at > $2
     ORDER BY last_seen_at DESC LIMIT 1`, [userId, new Date(Date.now() - config_1.config.offlineAfterMinutes * 60_000).toISOString()]);
    const online = (0, socket_1.isUserOnline)(userId);
    const fresh = !!device;
    let via = 'none';
    if (online || (fresh && !options.forceSms)) {
        via = online && fresh ? 'both' : 'push';
    }
    if (user?.sms_enabled !== false && (options.forceSms || !online || !fresh)) {
        const recipient = user?.sms_number || user?.phone;
        if (recipient) {
            const sent = await (0, sms_1.sendSms)(recipient, options.smsText || `${title}: ${body}`);
            if (sent)
                via = via === 'push' || via === 'both' ? 'both' : 'sms';
        }
    }
    const updated = await (0, db_1.one)('UPDATE notifications SET delivered_via = $1 WHERE id = $2 RETURNING *', [via, inserted.id]);
    (0, socket_1.emitToUser)(userId, 'notification', updated);
    return updated;
}
//# sourceMappingURL=notify.js.map