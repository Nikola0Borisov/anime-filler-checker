'use strict';

/*
 * A small key/value cache: memory first, then one JSON file per key on disk
 * so a restart does not refetch the multi-megabyte id mapping or every
 * AnimeFillerList page. Entries carry their write time; each read says how
 * old an entry it accepts.
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const MEMORY_LIMIT = 500;

function createCache(dir) {
    const memory = new Map();

    const fileOf = (key) => path.join(dir, crypto.createHash('sha1').update(key).digest('hex') + '.json');

    function remember(key, entry) {
        memory.delete(key);
        memory.set(key, entry);
        if (memory.size > MEMORY_LIMIT) memory.delete(memory.keys().next().value);
    }

    async function get(key, maxAge) {
        let entry = memory.get(key);
        if (!entry && dir) {
            try {
                entry = JSON.parse(await fs.readFile(fileOf(key), 'utf8'));
                remember(key, entry);
            } catch (_) { /* missing or unreadable */ }
        }
        if (!entry) return undefined;
        if (maxAge != null && Date.now() - entry.t > maxAge) return undefined;
        return entry.v;
    }

    async function set(key, value) {
        const entry = { t: Date.now(), v: value };
        remember(key, entry);
        if (!dir) return;
        try {
            await fs.mkdir(dir, { recursive: true });
            const file = fileOf(key);
            const tmp = file + '.' + process.pid + '.tmp';
            await fs.writeFile(tmp, JSON.stringify(entry));
            await fs.rename(tmp, file);
        } catch (err) {
            console.warn(`[cache] could not write ${key}: ${err.message}`);
        }
    }

    async function remove(key) {
        memory.delete(key);
        if (dir) await fs.rm(fileOf(key), { force: true }).catch(() => {});
    }

    // Value for `key` if younger than maxAge, otherwise produce() and store it.
    // Concurrent misses for one key share a single produce().
    const pending = new Map();
    async function cached(key, maxAge, produce) {
        const hit = await get(key, maxAge);
        if (hit !== undefined) return hit;
        if (pending.has(key)) return pending.get(key);
        const job = (async () => {
            const value = await produce();
            if (value !== undefined) await set(key, value);
            return value;
        })().finally(() => pending.delete(key));
        pending.set(key, job);
        return job;
    }

    return { get, set, remove, cached };
}

module.exports = { createCache };
