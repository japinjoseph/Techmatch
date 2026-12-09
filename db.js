"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.pool = void 0;
exports.query = query;
exports.one = one;
exports.tx = tx;
const crypto_1 = __importDefault(require("crypto"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const pg_1 = require("pg");
const pg_mem_1 = require("pg-mem");
const config_1 = require("./config");
function prepareSchema(source) {
    return source
        .replace(/CREATE EXTENSION[^;]*;/g, '')
        .replace(/CREATE OR REPLACE FUNCTION[\s\S]*?\$\$ LANGUAGE plpgsql;/g, '')
        .replace(/DROP TRIGGER[^;]*;/g, '')
        .replace(/CREATE TRIGGER[\s\S]*?set_updated_at\(\);/g, '');
}
function createPool() {
    if (!config_1.config.databaseUrl.startsWith('memory://')) {
        return new pg_1.Pool({ connectionString: config_1.config.databaseUrl, max: 10 });
    }
    const memory = (0, pg_mem_1.newDb)({ autoCreateForeignKeyIndices: true });
    memory.public.registerFunction({
        name: 'gen_random_uuid',
        returns: pg_mem_1.DataType.text,
        implementation: () => crypto_1.default.randomUUID(),
    });
    const root = path_1.default.join(__dirname, '..');
    memory.public.none(prepareSchema(fs_1.default.readFileSync(path_1.default.join(root, 'schema.sql'), 'utf8')));
    memory.public.none(fs_1.default.readFileSync(path_1.default.join(root, 'seed.sql'), 'utf8'));
    const adapter = memory.adapters.createPg();
    const memoryPool = new adapter.Pool();
    console.log('[db] in-memory demo database ready');
    return memoryPool;
}
exports.pool = createPool();
if (typeof exports.pool.on === 'function') {
    exports.pool.on('error', (err) => {
        console.error('[db] idle client error:', err.message);
    });
}
async function query(text, params = []) {
    const result = await exports.pool.query(text, params);
    return result.rows;
}
async function one(text, params = []) {
    const rows = await query(text, params);
    return rows[0] || null;
}
async function tx(work) {
    const client = await exports.pool.connect();
    try {
        await client.query('BEGIN');
        const result = await work(client);
        await client.query('COMMIT');
        return result;
    }
    catch (err) {
        await client.query('ROLLBACK');
        throw err;
    }
    finally {
        client.release();
    }
}
//# sourceMappingURL=db.js.map