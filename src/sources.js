'use strict';

/*
 * Network access to every outside source, each answer cached:
 * Cinemeta / Kitsu addon metadata, the Fribb id mapping, AnimeFillerList,
 * Jikan (MyAnimeList), the curated arc files, and Wikipedia.
 */

const Core = require('./core');

const ARCS_BASE = process.env.ARCS_BASE_URL
    || 'https://raw.githubusercontent.com/Nikola0Borisov/anime-filler-checker/main/data/arcs/';

const URLS = {
    cinemeta: (id) => `https://v3-cinemeta.strem.io/meta/series/${encodeURIComponent(id)}.json`,
    kitsuMeta: (id) => `https://anime-kitsu.strem.fun/meta/series/${encodeURIComponent(id)}.json`,
    mapping: 'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-mini.json',
    aflIndex: 'https://www.animefillerlist.com/shows',
    aflShow: (slug) => `https://www.animefillerlist.com/shows/${slug}`,
    malAnime: (mal) => `https://myanimelist.net/anime/${mal}`,
    jikanAnime: (mal) => `https://api.jikan.moe/v4/anime/${mal}`,
    jikanEpisodes: (mal, page) => `https://api.jikan.moe/v4/anime/${mal}/episodes?page=${page}`,
    arcs: (mal) => `${ARCS_BASE}${mal}.json`,
    wikiSearch: (q) => `https://en.wikipedia.org/w/api.php?action=opensearch&format=json&limit=3&search=${encodeURIComponent(q)}`,
    wikiText: (page) => `https://en.wikipedia.org/w/api.php?action=parse&format=json&prop=wikitext&page=${encodeURIComponent(page)}`,
};

const DAY = 24 * 3600 * 1000;
const TTL = { mapping: 30 * DAY, aflIndex: 30 * DAY, finished: 7 * DAY, airing: 1 * DAY, meta: 1 * DAY };

const USER_AGENT = 'anime-filler-checker (+https://github.com/Nikola0Borisov/anime-filler-checker)';

class HttpError extends Error {
    constructor(status, url) {
        super(`HTTP ${status} for ${url}`);
        this.status = status;
    }
}

async function fetchOk(url, ms) {
    const res = await fetch(url, {
        signal: AbortSignal.timeout(ms || 20000),
        headers: { 'user-agent': USER_AGENT, accept: '*/*' },
    });
    if (!res.ok) throw new HttpError(res.status, url);
    return res;
}

const getJson = async (url, ms) => (await fetchOk(url, ms)).json();
const getText = async (url, ms) => (await fetchOk(url, ms)).text();

// Short, readable reason for the Info Row.
function describe(err) {
    if (err instanceof HttpError) return err.status === 404 ? 'not found' : `server answered ${err.status}`;
    if (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) return 'timed out';
    if (err instanceof TypeError) return 'could not be reached';
    return (err && err.message) || String(err);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function createSources(cache) {
    const { cached } = cache;

    // Jikan allows about 3 requests a second for everyone using this server;
    // space them out and retry 429s.
    let jikanChain = Promise.resolve();
    function jikan(url) {
        const run = jikanChain.then(async () => {
            for (let attempt = 0; ; attempt++) {
                try {
                    return await getJson(url, 15000);
                } catch (err) {
                    if (err instanceof HttpError && err.status === 429 && attempt < 3) {
                        await sleep(1500 * (attempt + 1));
                        continue;
                    }
                    throw err;
                } finally {
                    await sleep(400);
                }
            }
        });
        jikanChain = run.catch(() => {});
        return run;
    }

    // Kept in memory once built: every stream request for every show needs it.
    let mappingPromise = null;
    let mappingLoadedAt = 0;
    function loadMapping() {
        if (mappingPromise && Date.now() - mappingLoadedAt > TTL.mapping) mappingPromise = null;
        if (!mappingPromise) {
            mappingLoadedAt = Date.now();
            mappingPromise = cached('mapping', TTL.mapping, async () => Core.buildMappingIndex(await getJson(URLS.mapping, 120000)))
                .catch((err) => { mappingPromise = null; throw err; });
        }
        return mappingPromise;
    }

    function loadMeta(id) {
        const url = id.startsWith('kitsu:') ? URLS.kitsuMeta(id) : URLS.cinemeta(id);
        return cached('meta:' + id, TTL.meta, async () => {
            const json = await getJson(url);
            const meta = json && json.meta;
            if (!meta) return null;
            return {
                id: meta.id,
                name: meta.name,
                aliases: meta.aliases || [],
                year: (/\d{4}/.exec(meta.releaseInfo || meta.year || '') || [])[0] || null,
                imdb_id: meta.imdb_id || null,
                videos: (meta.videos || []).map((v) => ({
                    id: v.id, season: v.season, episode: v.episode, released: v.released,
                    imdb_id: v.imdb_id, imdbSeason: v.imdbSeason, imdbEpisode: v.imdbEpisode,
                })),
            };
        });
    }

    async function loadAflIndex(force) {
        if (force) await cache.remove('afl:index');
        return cached('afl:index', TTL.aflIndex, async () => Core.parseAflShowIndex(await getText(URLS.aflIndex)));
    }

    function loadAflShow(slug, ttl) {
        return cached('afl:' + slug, ttl, async () => Core.parseAflEpisodes(await getText(URLS.aflShow(slug))));
    }

    function loadJikanAnime(mal) {
        return cached('jikan:anime:' + mal, TTL.finished, async () => {
            const json = await jikan(URLS.jikanAnime(mal));
            const d = json && json.data;
            return d ? { titles: Core.jikanTitles(d), airing: !!d.airing } : null;
        });
    }

    function loadJikanEpisodes(mal, ttl) {
        return cached('jikan:eps:' + mal, ttl, async () => {
            const pages = [];
            for (let page = 1; page <= 50; page++) {
                const json = await jikan(URLS.jikanEpisodes(mal, page));
                pages.push(json);
                if (!json.pagination || !json.pagination.has_next_page) break;
            }
            return Core.parseJikanEpisodes(pages);
        });
    }

    function loadArcs(mal, names, ttl) {
        return cached('arcs:' + mal, ttl, async () => {
            try {
                const data = await getJson(URLS.arcs(mal));
                if (!Core.validateArcs(data).length) return { source: 'Arc data', arcs: data.arcs };
                console.warn(`[arcs] arc data for MAL ${mal} failed validation; ignoring it.`);
            } catch (err) {
                if (!(err instanceof HttpError && err.status === 404)) throw err;
            }
            for (const name of names.slice(0, 2)) {
                try {
                    const search = await getJson(URLS.wikiSearch(`List of ${name} episodes`));
                    const page = (search[1] || []).find((t) => /^List of .* episodes/i.test(t));
                    if (!page) continue;
                    const parsed = await getJson(URLS.wikiText(page));
                    const text = parsed && parsed.parse && parsed.parse.wikitext && parsed.parse.wikitext['*'];
                    const arcs = Core.parseWikipediaArcs(text);
                    if (arcs) return { source: 'Wikipedia', arcs };
                } catch (_) { /* try the next name */ }
            }
            return { source: null, arcs: [] };
        });
    }

    return { loadMapping, loadMeta, loadAflIndex, loadAflShow, loadJikanAnime, loadJikanEpisodes, loadArcs };
}

module.exports = { createSources, describe, HttpError, URLS, TTL };
