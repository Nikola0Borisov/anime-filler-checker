'use strict';

/*
 * Builds the Classification, Absolute Episode and Story Arc of every episode
 * of one show, and keeps recent results in memory so each episode's stream
 * request is a lookup.
 */

const Core = require('./core');
const { describe, URLS, TTL } = require('./sources');

const SHOW_TTL = 6 * 3600 * 1000;     // a complete result, before rebuilding from (cached) sources
const ERROR_TTL = 5 * 60 * 1000;      // a failed build, before trying again
const MAX_SHOWS = 300;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Everything the Info Row needs for one show, or null when the show has no
// Anime Match. `report(partial)` receives the result before MyAnimeList is in,
// because Jikan is slow and often down.
async function buildShowData(sources, showId, overrideSlug, report) {
    const mapping = await sources.loadMapping();
    const isKitsu = showId.startsWith('kitsu:');
    let records;
    let imdbId = null;
    let kitsuRecord = null;
    if (isKitsu) {
        kitsuRecord = mapping.kitsu[showId.slice(6)];
        if (!kitsuRecord) return null;
        imdbId = kitsuRecord.imdb;
        records = imdbId && mapping.imdb[imdbId] ? mapping.imdb[imdbId] : [kitsuRecord];
    } else if (/^tt\d+$/.test(showId)) {
        imdbId = showId;
        records = mapping.imdb[showId];
        if (!records) return null;
    } else {
        return null;
    }

    const anchor = Core.anchorRecord(records);
    const meta = await sources.loadMeta(showId);
    if (!meta) throw new Error('Stremio metadata unavailable');
    const ttl = Core.isAiring(meta.videos) ? TTL.airing : TTL.finished;

    // Absolute Episode numbering.
    let absoluteOf;
    if (isKitsu) {
        let imdbAbsolute = null;
        if (imdbId) {
            const [cine, anchorKitsu] = await Promise.all([
                sources.loadMeta(imdbId).catch(() => null),
                anchor.kitsu ? sources.loadMeta('kitsu:' + anchor.kitsu).catch(() => null) : null,
            ]);
            if (cine) imdbAbsolute = Core.buildAbsoluteIndex(cine.videos, anchorKitsu && anchorKitsu.videos, imdbId);
        }
        absoluteOf = (v) => {
            if (!(v.episode > 0)) return null;
            if (imdbAbsolute && v.imdbSeason > 0 && v.imdbEpisode > 0) return imdbAbsolute(v.imdbSeason, v.imdbEpisode);
            if (kitsuRecord.season === null) return kitsuRecord.offset + v.episode;
            if (kitsuRecord === anchor || (kitsuRecord.season === 1 && kitsuRecord.offset === 0)) return v.episode;
            return null;
        };
    } else {
        const anchorKitsu = anchor.kitsu ? await sources.loadMeta('kitsu:' + anchor.kitsu).catch(() => null) : null;
        const abs = Core.buildAbsoluteIndex(meta.videos, anchorKitsu && anchorKitsu.videos, imdbId);
        absoluteOf = (v) => abs(v.season, v.episode);
    }

    const regular = meta.videos.filter((v) => (isKitsu ? v.episode > 0 : v.season > 0 && v.episode > 0));
    const episodes = regular.map((v) => {
        const absolute = absoluteOf(v);
        const mal = isKitsu
            ? { mal: kitsuRecord.mal, episode: v.episode }
            : Core.resolveMalEpisode(records, v.season, v.episode, absolute);
        const label = isKitsu ? `E${v.episode}` : `S${v.season}E${v.episode}`;
        return { video: v, absolute, mal, label };
    });

    const errors = [];
    const malIds = [...new Set(episodes.map((e) => e.mal && e.mal.mal).filter(Boolean))];
    const malEpisodes = {};
    let afl = null;
    let arcs = { source: null, arcs: [] };

    const assemble = (complete) => {
        const byVideoId = {};
        const list = [];
        for (const e of episodes) {
            const aflType = afl && e.absolute != null ? afl.episodes[e.absolute] : undefined;
            const malEp = e.mal && malEpisodes[e.mal.mal] ? malEpisodes[e.mal.mal][e.mal.episode] : undefined;
            const info = {
                classification: Core.classify(aflType, malEp),
                absolute: e.absolute,
                label: e.label,
                arc: Core.arcAt(arcs.arcs, e.absolute),
            };
            byVideoId[e.video.id] = info;
            if (info.absolute != null) list.push(info);
        }
        list.sort((a, b) => a.absolute - b.absolute);
        const hasData = !!afl || Object.keys(malEpisodes).length > 0;
        return {
            showId,
            name: meta.name,
            link: afl ? URLS.aflShow(afl.slug) : URLS.malAnime(anchor.mal),
            aflSlug: afl ? afl.slug : null,
            arcSource: arcs.source,
            hasData,
            complete,
            errors: [...errors],
            byVideoId,
            episodes: list.map(({ absolute, classification, label }) => ({ absolute, classification, label })),
        };
    };

    // MAL titles help match AnimeFillerList, but Jikan is slow or down often
    // enough that nothing waits on it unless it has to.
    let jikanFailed = false;
    const animePromise = sources.loadJikanAnime(anchor.mal).catch((err) => {
        jikanFailed = true;
        console.warn(`[jikan] anime ${anchor.mal}: ${describe(err)}`);
        return null;
    });
    const stremioNames = [meta.name, ...(meta.aliases || [])].filter(Boolean);

    // Primary Source.
    const loadPrimary = async () => {
        try {
            const withYear = (titles) => (meta.year ? [...titles, ...titles.map((t) => `${t} ${meta.year}`)] : titles);
            let titles = stremioNames;
            let slug = overrideSlug;
            if (!slug) {
                const index = await sources.loadAflIndex(false);
                slug = Core.matchAflSlug(index, titles, meta.year);
                if (!slug) {
                    const anime = await animePromise;
                    if (anime && anime.titles.length) {
                        titles = [...stremioNames, ...anime.titles];
                        slug = Core.matchAflSlug(index, titles, meta.year);
                    }
                }
            }
            if (!slug) return;
            const page = await sources.loadAflShow(slug, ttl);
            if (overrideSlug || Core.aflPageMatches(page.title, withYear(titles))) afl = { slug, ...page };
            else console.info(`[afl] page "${page.title}" (${slug}) does not match "${meta.name}"; not using it.`);
        } catch (err) {
            errors.push('AnimeFillerList ' + describe(err) + '.');
        }
    };

    const loadStoryArcs = async () => {
        try {
            arcs = await sources.loadArcs(anchor.mal, stremioNames, ttl);
        } catch (err) {
            errors.push('Story arcs ' + describe(err) + '.');
        }
    };

    await Promise.all([loadPrimary(), loadStoryArcs()]);
    report(assemble(false));

    // Secondary Source: every MAL entry this show's episodes fall into.
    await animePromise;
    if (jikanFailed) {
        errors.push('MyAnimeList (Jikan) is not responding; Recap labels are unavailable for now.');
    } else {
        for (const mal of malIds) {
            try {
                malEpisodes[mal] = await sources.loadJikanEpisodes(mal, ttl);
            } catch (err) {
                errors.push('MyAnimeList ' + describe(err) + '.');
                break; // Jikan is down or throttling; do not hammer it
            }
        }
    }
    return assemble(true);
}

function hasAnimeMatch(mapping, showId) {
    if (showId.startsWith('kitsu:')) return !!mapping.kitsu[showId.slice(6)];
    return !!mapping.imdb[showId];
}

function createShowService(sources) {
    const shows = new Map(); // key -> { at, done, partial, failed, promise }

    // A build still running is never stale. A finished one is kept for
    // SHOW_TTL, or only ERROR_TTL when a source failed, so it is retried soon.
    function isStale(entry) {
        if (!entry) return true;
        const age = Date.now() - entry.at;
        if (entry.failed) return age > ERROR_TTL;
        if (entry.done === undefined) return false;
        if (entry.done && entry.done.errors.length) return age > ERROR_TTL;
        return age > SHOW_TTL;
    }

    function start(key, showId, overrideSlug) {
        const entry = { at: Date.now(), done: undefined, partial: null, failed: null, promise: null };
        let partialReady;
        entry.partialReady = new Promise((r) => { partialReady = r; });
        entry.promise = buildShowData(sources, showId, overrideSlug, (partial) => { entry.partial = partial; partialReady(); })
            .then((data) => { entry.done = data; })
            .catch((err) => {
                console.warn(`[show] ${showId}: ${err && err.stack || err}`);
                entry.failed = 'Could not load episode data: ' + describe(err) + '.';
            });
        shows.delete(key);
        shows.set(key, entry);
        if (shows.size > MAX_SHOWS) shows.delete(shows.keys().next().value);
        return entry;
    }

    // The show's data, waiting at most `deadline` ms. While a build is still
    // running this returns its partial result (or a placeholder), and the
    // build carries on so the next request finds it finished.
    async function lookup(showId, overrideSlug, deadline) {
        const key = showId + '|' + (overrideSlug || '');
        let entry = shows.get(key);
        if (isStale(entry)) {
            // Most stream requests are for shows that are not anime: answer
            // those from the id mapping alone, without starting a build.
            const mapping = await Promise.race([sources.loadMapping().catch(() => null), sleep(deadline).then(() => null)]);
            if (!mapping || !hasAnimeMatch(mapping, showId)) return null;
            entry = shows.get(key) || entry; // another request may have started it meanwhile
            if (isStale(entry)) entry = start(key, showId, overrideSlug);
        }
        if (entry.done === undefined && !entry.failed) {
            // Answer once AnimeFillerList and arcs are in; give MyAnimeList
            // only a short grace period, since the build continues anyway.
            await Promise.race([entry.promise, entry.partialReady, sleep(deadline)]);
            if (entry.done === undefined && !entry.failed && entry.partial) {
                await Promise.race([entry.promise, sleep(Math.min(deadline, 1500))]);
            }
        }
        if (entry.done !== undefined) return entry.done;
        if (entry.failed) return { showId, hasData: false, complete: true, errors: [entry.failed], episodes: [], byVideoId: {} };
        if (entry.partial) return entry.partial;
        return { showId, hasData: false, complete: false, errors: [], episodes: [], byVideoId: {} };
    }

    return { lookup };
}

module.exports = { buildShowData, createShowService };
