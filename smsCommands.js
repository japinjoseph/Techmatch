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
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleInboundSms = handleInboundSms;
const db_1 = require("./db");
const sms_1 = require("./sms");
const svc = __importStar(require("./services"));
const utils_1 = require("./utils");
const PESO = '₱';
async function reply(phone, message) {
    await (0, sms_1.sendSms)(phone, message);
    return message;
}
async function findRequest(ref) {
    return (0, db_1.one)('SELECT * FROM service_requests WHERE id::text = $1 OR id::text LIKE $1 || \'%\' ORDER BY created_at DESC LIMIT 1', [ref]);
}
async function findBid(ref) {
    return (0, db_1.one)('SELECT * FROM bids WHERE id::text = $1 OR id::text LIKE $1 || \'%\' ORDER BY created_at DESC LIMIT 1', [ref]);
}
const HELP = 'TechMatch SMS commands:\nBID <ref> <amount> [note]\nINSPECT <ref> <fee>\nACCEPT <bid ref>\nREJECT <bid ref>\nSTATUS <ref>\nJOBS\nAVAILABLE\nOFFLINE';
async function handleInboundSms(from, text) {
    await (0, sms_1.logInboundSms)(from, text);
    const parsed = (0, utils_1.parseSmsCommand)(text);
    if (!parsed)
        return reply(from, HELP);
    const user = await (0, db_1.one)('SELECT * FROM users WHERE phone = $1', [from]);
    if (!user)
        return reply(from, 'This number is not registered on TechMatch.');
    try {
        switch (parsed.command) {
            case 'HELP':
                return reply(from, HELP);
            case 'BID':
            case 'INSPECT': {
                if (user.role !== 'technician')
                    return reply(from, 'Only technicians can bid.');
                const [ref, rawAmount, ...noteParts] = parsed.args;
                if (!ref || !rawAmount)
                    return reply(from, `Usage: ${parsed.command} <ref> <amount> [note]`);
                const request = await findRequest(ref);
                if (!request)
                    return reply(from, `No request found for "${ref}".`);
                const bid = await svc.placeBid(user.id, {
                    request_id: request.id,
                    amount: rawAmount,
                    note: noteParts.join(' '),
                    kind: parsed.command === 'INSPECT' ? 'inspection' : 'quote',
                });
                return reply(from, `${parsed.command === 'INSPECT' ? 'Inspection offer' : 'Bid'} ${PESO}${Number(bid.amount).toFixed(2)} sent. Bid ref: ${bid.id.slice(0, 8)}`);
            }
            case 'ACCEPT': {
                if (user.role !== 'homeowner')
                    return reply(from, 'Only homeowners can accept bids.');
                const bid = await findBid(parsed.args[0] || '');
                if (!bid)
                    return reply(from, 'Bid not found.');
                const result = await svc.acceptBid(bid.id, user.id);
                return reply(from, result.job
                    ? `Bid accepted. Job ${result.job.id.slice(0, 8)} created.`
                    : 'Inspection approved. Technician will be notified.');
            }
            case 'REJECT': {
                if (user.role !== 'homeowner')
                    return reply(from, 'Only homeowners can reject bids.');
                const bid = await findBid(parsed.args[0] || '');
                if (!bid)
                    return reply(from, 'Bid not found.');
                await svc.rejectBid(bid.id, user.id);
                return reply(from, 'Bid rejected.');
            }
            case 'STATUS': {
                const request = await findRequest(parsed.args[0] || '');
                if (!request)
                    return reply(from, 'Request not found.');
                await svc.getRequestForUser(request.id, { id: user.id, role: user.role });
                const bids = await svc.listBids({ requestId: request.id }, { id: user.id, role: user.role });
                return reply(from, `Request ${request.id.slice(0, 8)}: ${request.title}. Status: ${request.status}. Bids: ${bids.length}.`);
            }
            case 'JOBS': {
                const jobs = await svc.listJobs(user.id, user.role);
                if (!jobs.length)
                    return reply(from, 'You have no jobs yet.');
                const lines = jobs.slice(0, 10).map((j) => `${j.id.slice(0, 8)} ${j.title} [${j.status}]`);
                return reply(from, `Your jobs:\n${lines.join('\n')}`);
            }
            case 'AVAILABLE':
            case 'OFFLINE': {
                if (user.role !== 'technician')
                    return reply(from, 'Only technicians can set availability.');
                await svc.setAvailability(user.id, parsed.command === 'AVAILABLE');
                return reply(from, `You are now ${parsed.command === 'AVAILABLE' ? 'available' : 'offline'}.`);
            }
            default:
                return reply(from, `Unknown command "${parsed.command}".\n${HELP}`);
        }
    }
    catch (err) {
        return reply(from, `TechMatch: ${err.message || 'Could not complete that command.'}`);
    }
}
//# sourceMappingURL=smsCommands.js.map