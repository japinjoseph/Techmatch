"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.auth = auth;
exports.roles = roles;
exports.currentUser = currentUser;
const utils_1 = require("./utils");
function auth(req, _res, next) {
    const header = req.headers.authorization || '';
    const token = header.replace(/^Bearer\s+/i, '').trim();
    if (!token)
        return next(new utils_1.AppError(401, 'Please log in'));
    req.user = (0, utils_1.verifyToken)(token);
    next();
}
function roles(...allowed) {
    return (req, _res, next) => {
        const user = req.user;
        if (!user || !allowed.includes(user.role)) {
            return next(new utils_1.AppError(403, 'Not allowed for this account type'));
        }
        next();
    };
}
function currentUser(req) {
    return req.user;
}
//# sourceMappingURL=middleware.js.map