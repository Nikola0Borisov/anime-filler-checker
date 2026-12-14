'use strict';

/*
 * The Stremio addon protocol over plain node:http, no dependencies:
 *
 *   /manifest.json                     the addon, default settings
 *   /<config>/manifest.json            the same, with the user's settings
 *   /[<config>/]stream/series/<id>.json  the Info Row for one episode
 *   /configure, /<config>/configure    install page with the settings form
 *
 * <config> is the base64url JSON from Core.encodeConfig.
 */

const http = require('node:http');
const Core = require('./core');
const { configurePage } = require('./configure');
const pkg = require('../package.json');

const MANIFEST = {
    id: 'community.anime-filler-checker',
    version: pkg.version,
    name: 'Anime Filler Checker',
    description: 'Shows whether an anime episode is Canon, Mixed, Filler or Recap, and which story arc it belongs to, as the first row of the episode\'s stream list. Data from AnimeFillerList and MyAnimeList (via Jikan).',
    resources: ['stream'],
    types: ['series', 'anime'],
    idPrefixes: ['tt', 'kitsu'],
    catalogs: [],
    behaviorHints: { configurable: true, configurationRequired: false },
};

function send(res, status, body, headers) {
    res.writeHead(status, {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
        ...headers,
    });
    res.end(body);
}

function sendJson(res, value, maxAgeSeconds) {
    send(res, 200, JSON.stringify(value), {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': maxAgeSeconds > 0 ? `public, max-age=${maxAgeSeconds}` : 'no-store',
    });
}

function createAddonServer({ shows, streamDeadline }) {
    async function streamResponse(type, id, config) {
        const target = Core.parseStreamId(type, id);
        if (!target) return { body: { streams: [] }, maxAge: 7 * 24 * 3600 };
        const override = Core.parseSlugOverrides(config.overrides)[target.showId] || null;
        const show = await shows.lookup(target.showId, override, streamDeadline);
        if (!show) return { body: { streams: [] }, maxAge: 24 * 3600 };
        const row = Core.infoRow(show, show.byVideoId[target.videoId], config);
        const settled = show.complete && !show.errors.length;
        // Ask clients to come back soon while MyAnimeList is still loading.
        const maxAge = settled ? 6 * 3600 : 0;
        const body = { streams: row ? [row] : [] };
        if (settled) body.cacheMaxAge = maxAge;
        return { body, maxAge };
    }

    async function handle(req, res) {
        if (req.method === 'OPTIONS') return send(res, 204, '');
        if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');

        const url = new URL(req.url, 'http://localhost');
        let parts = url.pathname.split('/').filter(Boolean);
        let configText = '';
        if (parts.length && !['manifest.json', 'stream', 'configure', 'health'].includes(parts[0])) {
            configText = parts[0];
            parts = parts.slice(1);
        }
        const config = Core.decodeConfig(configText);

        if (!parts.length) {
            return send(res, 302, '', { location: (configText ? '/' + configText : '') + '/configure' });
        }
        if (parts[0] === 'health') return sendJson(res, { ok: true, version: pkg.version }, 0);
        if (parts[0] === 'manifest.json' && parts.length === 1) return sendJson(res, MANIFEST, 24 * 3600);
        if (parts[0] === 'configure' && parts.length === 1) {
            return send(res, 200, configurePage(MANIFEST, config), {
                'content-type': 'text/html; charset=utf-8',
                'cache-control': 'no-store',
            });
        }
        if (parts[0] === 'stream' && parts.length === 3 && parts[2].endsWith('.json')) {
            const type = decodeURIComponent(parts[1]);
            const id = decodeURIComponent(parts[2].slice(0, -'.json'.length));
            try {
                const { body, maxAge } = await streamResponse(type, id, config);
                return sendJson(res, body, maxAge);
            } catch (err) {
                console.warn(`[stream] ${id}: ${err && err.stack || err}`);
                return sendJson(res, { streams: [] }, 0);
            }
        }
        return send(res, 404, 'Not found', { 'content-type': 'text/plain; charset=utf-8' });
    }

    return http.createServer((req, res) => {
        handle(req, res).catch((err) => {
            console.warn(`[http] ${req.url}: ${err && err.stack || err}`);
            if (!res.headersSent) send(res, 500, 'Internal error');
        });
    });
}

module.exports = { createAddonServer, MANIFEST };
