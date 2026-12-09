"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const db_1 = require("./db");
async function main() {
    const root = path_1.default.join(__dirname, '..');
    const schema = fs_1.default.readFileSync(path_1.default.join(root, 'schema.sql'), 'utf8');
    await db_1.pool.query(schema);
    console.log('[db] schema ready');
    if (process.argv.includes('--seed')) {
        const seed = fs_1.default.readFileSync(path_1.default.join(root, 'seed.sql'), 'utf8');
        await db_1.pool.query(seed);
        console.log('[db] seed ready');
    }
    await db_1.pool.end();
}
main().catch((err) => {
    console.error('[db-init]', err);
    process.exit(1);
});
//# sourceMappingURL=db-init.js.map