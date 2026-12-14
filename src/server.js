'use strict';

const path = require('node:path');
const { createCache } = require('./cache');
const { createSources } = require('./sources');
const { createShowService } = require('./show');
const { createAddonServer } = require('./addon');

const PORT = Number(process.env.PORT) || 7000;
const HOST = process.env.HOST || '0.0.0.0';
const CACHE_DIR = process.env.CACHE_DIR || path.join(__dirname, '..', '.cache');
const STREAM_DEADLINE_MS = Number(process.env.STREAM_DEADLINE_MS) || 8000;

const cache = createCache(CACHE_DIR);
const sources = createSources(cache);
const shows = createShowService(sources);
const server = createAddonServer({ shows, streamDeadline: STREAM_DEADLINE_MS });

server.listen(PORT, HOST, () => {
    console.info(`Anime Filler Checker listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}/manifest.json`);
    console.info(`Cache directory: ${CACHE_DIR}`);
});

// Every stream request needs the id mapping; load it before the first one.
sources.loadMapping()
    .then(() => console.info('Id mapping ready.'))
    .catch((err) => console.warn('Id mapping failed to load (will retry on demand): ' + err.message));

for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.close(() => process.exit(0)));
}
