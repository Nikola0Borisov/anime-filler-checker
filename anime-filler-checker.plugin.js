/**
 * @name Anime Filler Checker
 * @description Canon, Mixed, Filler and Recap badges, story arcs, and quick filters for anime episode lists. Data from AnimeFillerList and MyAnimeList (via Jikan).
 * @author Nikola Borisov
 * @version 1.0.0
 * @updateUrl https://raw.githubusercontent.com/Nikola0Borisov/anime-filler-checker/main/anime-filler-checker.plugin.js
 * @source https://github.com/Nikola0Borisov/anime-filler-checker
 * @homepage https://github.com/Nikola0Borisov/anime-filler-checker
 * @license MIT
 */

/*
 * How this file is organised
 *
 *   Core    Pure functions: parsing, matching, numbering, merging, filtering.
 *           No DOM, no network. Unit-tested with `node --test`.
 *   Sources Network + cache: Cinemeta / Kitsu addon metadata, the Fribb id
 *           mapping, AnimeFillerList, Jikan, arc data, Wikipedia.
 *   UI      Finds Stremio's episode rows, adds badges, arc headers and the
 *           Summary Bar, and hides rows the current Filter excludes.
 *
 * Vocabulary (see CONTEXT.md in the repository): Classification, Canon, Mixed,
 * Filler, Recap, Unknown, Primary Source (AnimeFillerList), Secondary Source
 * (MyAnimeList), Anime Match, Absolute Episode, Story Arc, Summary Bar, Filter.
 */

const AnimeFillerCheckerCore = (() => {
    'use strict';

    const CLASSIFICATIONS = ['canon', 'mixed', 'filler', 'recap', 'unknown'];

    const FILTERS = {
        'all': () => true,
        'hide-filler': (c) => c !== 'filler' && c !== 'recap',
        'canon-only': (c) => c === 'canon' || c === 'unknown',
        'filler-only': (c) => c === 'filler' || c === 'recap',
    };

    const FILTER_LABELS = {
        'all': 'All',
        'hide-filler': 'Hide Filler',
        'canon-only': 'Canon Only',
        'filler-only': 'Filler Only',
    };

    function filterAdmits(filter, classification) {
        const fn = FILTERS[filter] || FILTERS.all;
        return fn(classification || 'unknown');
    }

    // ---------------------------------------------------------------- text

    function decodeEntities(text) {
        return String(text)
            .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
            .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'")
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&nbsp;/g, ' ')
            .replace(/&amp;/g, '&');
    }

    function stripTags(html) {
        return decodeEntities(String(html).replace(/<[^>]*>/g, '')).trim();
    }

    function normalizeTitle(title) {
        return decodeEntities(String(title || ''))
            .normalize('NFKD')
            .replace(/[̀-ͯ]/g, '')
            .toLowerCase()
            .replace(/[×✕]/g, 'x')
            .replace(/&/g, ' and ')
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
    }

    // ------------------------------------------------------ AnimeFillerList

    const AFL_TYPE_BY_CLASS = {
        'manga_canon': 'canon',
        'anime_canon': 'canon',
        'mixed_canon/filler': 'mixed',
        'filler': 'filler',
    };

    // Variants an AnimeFillerList index name can be matched by.
    // "Attack on Titan (Shingeki no Kyojin)" -> full, "attack on titan", "shingeki no kyojin".
    // A parenthetical that is only a year or number is not a title on its own.
    function aflNameVariants(name) {
        const variants = new Set();
        const full = normalizeTitle(name);
        if (full) variants.add(full);
        const outside = normalizeTitle(String(name).replace(/\([^)]*\)/g, ' '));
        if (outside) variants.add(outside);
        for (const m of String(name).matchAll(/\(([^)]*)\)/g)) {
            const inner = normalizeTitle(m[1]);
            if (inner && !/^\d+$/.test(inner)) variants.add(inner);
        }
        return [...variants];
    }

    function parseAflShowIndex(html) {
        const shows = [];
        const seen = new Set();
        const re = /<a\s+href="\/shows\/([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        let m;
        while ((m = re.exec(html))) {
            const slug = m[1];
            const name = stripTags(m[2]);
            if (!name || seen.has(slug + '|' + name)) continue;
            seen.add(slug + '|' + name);
            shows.push({ slug, name, full: normalizeTitle(name), variants: aflNameVariants(name) });
        }
        return shows;
    }

    // Match a show to an AnimeFillerList slug by exact title, never by guess.
    // Tier 1 compares whole index names, tier 2 also their parts. A tier that
    // finds two different slugs is ambiguous and stops the search.
    // With a year, titles + year are tried first, so "Hunter x Hunter" (2011)
    // finds "Hunter × Hunter (2011)" instead of being ambiguous with 1999.
    function matchAflSlug(index, candidateTitles, year) {
        if (year) {
            const withYear = matchAflSlug(index, candidateTitles.map((t) => `${t} ${year}`));
            if (withYear) return withYear;
        }
        const candidates = new Set(candidateTitles.map(normalizeTitle).filter(Boolean));
        if (!candidates.size) return null;
        const tiers = [
            (show) => candidates.has(show.full),
            (show) => show.variants.some((v) => candidates.has(v)),
        ];
        for (const test of tiers) {
            const slugs = new Set(index.filter(test).map((s) => s.slug));
            if (slugs.size === 1) return [...slugs][0];
            if (slugs.size > 1) return null;
        }
        return null;
    }

    function parseAflEpisodes(html) {
        const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
        const title = h1 ? stripTags(h1[1]).replace(/\s*Filler List\s*$/i, '').trim() : null;
        const episodes = {};
        const re = /<tr\b([^>]*)>/gi;
        let m;
        while ((m = re.exec(html))) {
            const attrs = m[1];
            const id = /\bid="eps-(\d+)"/.exec(attrs);
            const cls = /\bclass="([^"]*)"/.exec(attrs);
            if (!id || !cls) continue;
            const type = cls[1].split(/\s+/).map((t) => AFL_TYPE_BY_CLASS[t]).find(Boolean);
            if (type) episodes[Number(id[1])] = type;
        }
        return { title, episodes };
    }

    // The show index on AnimeFillerList has links that point at the wrong show,
    // so a fetched page must carry a title we expected before we trust it.
    function aflPageMatches(pageTitle, expectedTitles) {
        if (!pageTitle) return false;
        const page = new Set(aflNameVariants(pageTitle));
        return expectedTitles.some((t) => page.has(normalizeTitle(t)));
    }

    function parseSlugOverrides(text) {
        const overrides = {};
        for (const part of String(text || '').split(/[,\n;]+/)) {
            const m = /^\s*([^=\s]+)\s*=\s*([a-z0-9-]+)\s*$/i.exec(part);
            if (m) overrides[m[1]] = m[2].toLowerCase();
        }
        return overrides;
    }

    // ---------------------------------------------------- Fribb id mapping

    // Compact the Fribb anime-lists data to what we need.
    //   imdb[tt]   -> [{ mal, kitsu, season, offset }]
    //   kitsu[id]  -> { mal, kitsu, season, offset, imdb }
    // season: TVDB season the entry covers, or null when it is numbered
    // absolutely; offset: episodes before this entry within that numbering.
    // Specials (TVDB season 0) are dropped.
    function buildMappingIndex(list) {
        const imdb = {};
        const kitsu = {};
        for (const e of list || []) {
            if (!e || typeof e.mal_id !== 'number') continue;
            if (!['TV', 'ONA', 'OVA'].includes(e.type)) continue;
            const season = e.season && typeof e.season.tvdb === 'number' ? e.season.tvdb : null;
            if (season === 0) continue;
            const offset = e.episode_offset && typeof e.episode_offset.tvdb === 'number' ? e.episode_offset.tvdb : 0;
            const ids = Array.isArray(e.imdb_id) ? e.imdb_id : (e.imdb_id ? [e.imdb_id] : []);
            const record = { mal: e.mal_id, kitsu: typeof e.kitsu_id === 'number' ? e.kitsu_id : null, season, offset };
            for (const tt of ids) {
                if (!/^tt\d+$/.test(tt)) continue;
                (imdb[tt] = imdb[tt] || []).push(record);
            }
            if (record.kitsu !== null) kitsu[record.kitsu] = { ...record, imdb: ids[0] || null };
        }
        return { imdb, kitsu };
    }

    // The entry that starts the show: absolute numbering from episode 1 if there
    // is one, otherwise season 1. Story Arcs are keyed by its MAL id.
    function anchorRecord(records) {
        if (!records || !records.length) return null;
        const rank = (r) => [r.season === null ? 0 : 1, r.season === null ? 0 : r.season, r.offset];
        return [...records].sort((a, b) => {
            const ra = rank(a), rb = rank(b);
            for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i];
            return a.mal - b.mal;
        })[0];
    }

    // Which MAL entry and episode a Stremio episode is.
    function resolveMalEpisode(records, season, episode, absolute) {
        const pick = (list, n) => {
            const fits = list.filter((r) => r.offset < n);
            if (!fits.length) return null;
            const best = fits.reduce((a, b) => (b.offset > a.offset ? b : a));
            return { mal: best.mal, episode: n - best.offset };
        };
        if (season != null && episode != null) {
            const hit = pick(records.filter((r) => r.season === season), episode);
            if (hit) return hit;
        }
        if (absolute != null) {
            return pick(records.filter((r) => r.season === null), absolute);
        }
        return null;
    }

    // ------------------------------------------------- Absolute Episodes

    // Stremio (Cinemeta) splits long anime into TVDB seasons whose numbering
    // drifts from the original broadcast numbering. The Kitsu addon publishes
    // the exact imdbSeason/imdbEpisode -> episode mapping, so it is preferred;
    // seasons it does not cover fall back to summing earlier seasons' lengths.
    function buildAbsoluteIndex(cinemetaVideos, kitsuVideos, imdbId) {
        const fromKitsu = new Map();
        const kitsuSeasons = new Set();
        for (const v of kitsuVideos || []) {
            if (imdbId && v.imdb_id && v.imdb_id !== imdbId) continue;
            if (!(v.imdbSeason > 0) || !(v.imdbEpisode > 0) || !(v.episode > 0)) continue;
            const key = v.imdbSeason + ':' + v.imdbEpisode;
            if (!fromKitsu.has(key)) fromKitsu.set(key, v.episode);
            kitsuSeasons.add(v.imdbSeason);
        }
        const bySeason = new Map();
        for (const v of cinemetaVideos || []) {
            if (!(v.season > 0) || !(v.episode > 0)) continue;
            bySeason.set(v.season, Math.max(bySeason.get(v.season) || 0, v.episode));
        }
        const base = new Map();
        let total = 0;
        for (const s of [...bySeason.keys()].sort((a, b) => a - b)) {
            base.set(s, total);
            total += bySeason.get(s);
        }
        return (season, episode) => {
            if (!(season > 0) || !(episode > 0)) return null;
            const key = season + ':' + episode;
            if (kitsuSeasons.has(season)) return fromKitsu.has(key) ? fromKitsu.get(key) : null;
            return base.has(season) ? base.get(season) + episode : null;
        };
    }

    // ------------------------------------------------------------ Jikan

    function parseJikanEpisodes(pages) {
        const episodes = {};
        for (const page of pages) {
            for (const ep of (page && page.data) || []) {
                if (typeof ep.mal_id !== 'number') continue;
                episodes[ep.mal_id] = { filler: !!ep.filler, recap: !!ep.recap };
            }
        }
        return episodes;
    }

    function jikanTitles(anime) {
        if (!anime) return [];
        const titles = [anime.title, anime.title_english, anime.title_japanese];
        for (const t of anime.titles || []) titles.push(t.title);
        for (const t of anime.title_synonyms || []) titles.push(t);
        return titles.filter((t) => typeof t === 'string' && /[a-z]/i.test(t));
    }

    // ---------------------------------------------------- Classification

    // aflType: 'canon' | 'mixed' | 'filler' | undefined (Primary Source)
    // malEpisode: { filler, recap } | undefined (Secondary Source)
    function classify(aflType, malEpisode) {
        if (malEpisode && malEpisode.recap) return 'recap';
        if (aflType) return aflType;
        if (malEpisode) return malEpisode.filler ? 'filler' : 'canon';
        return 'unknown';
    }

    function summarize(classifications) {
        const counts = { canon: 0, mixed: 0, filler: 0, recap: 0, unknown: 0 };
        for (const c of classifications) counts[c in counts ? c : 'unknown']++;
        return counts;
    }

    // ------------------------------------------------------- Story Arcs

    function validateArcs(data) {
        const errors = [];
        if (!data || !Array.isArray(data.arcs)) return ['missing "arcs" array'];
        let previousEnd = 0;
        data.arcs.forEach((arc, i) => {
            const where = `arc ${i} (${arc && arc.name})`;
            if (!arc || typeof arc.name !== 'string' || !arc.name.trim()) errors.push(`${where}: missing name`);
            if (!Number.isInteger(arc.start) || arc.start < 1) errors.push(`${where}: bad start`);
            const open = arc.end === null;
            if (!open && (!Number.isInteger(arc.end) || arc.end < arc.start)) errors.push(`${where}: bad end`);
            if (open && i !== data.arcs.length - 1) errors.push(`${where}: only the last arc may be open-ended`);
            if (arc.start <= previousEnd) errors.push(`${where}: overlaps or is out of order`);
            previousEnd = open ? Infinity : arc.end;
        });
        return errors;
    }

    function arcAt(arcs, absolute) {
        if (!arcs || absolute == null) return null;
        for (const arc of arcs) {
            if (absolute >= arc.start && (arc.end === null || absolute <= arc.end)) return arc;
        }
        return null;
    }

    // Wikipedia fallback: a {{Series overview}} on a "List of X episodes" page
    // gives each season's episode count. Only rows whose label literally says
    // "arc" or "saga" become Story Arcs; a season is not an arc.
    function parseWikipediaArcs(wikitext) {
        const overview = /\{\{\s*Series overview([\s\S]*?)\n\}\}/i.exec(wikitext || '');
        if (!overview) return null;
        // Flatten [[target|text]] links first so their "|" does not end a field.
        const body = overview[1].replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1');
        const rows = new Map();
        const field = /\|\s*(link|title|episodes|label)(\d+)\s*=\s*([^\n|]*)/gi;
        let m;
        while ((m = field.exec(body))) {
            const n = Number(m[2]);
            const row = rows.get(n) || {};
            row[m[1].toLowerCase()] = m[3].trim();
            rows.set(n, row);
        }
        const arcs = [];
        let start = 1;
        for (const n of [...rows.keys()].sort((a, b) => a - b)) {
            const row = rows.get(n);
            const count = parseInt(row.episodes, 10);
            if (!(count > 0)) return null; // cannot place later rows without every count
            const rawLabel = row.title || row.label || row.link || '';
            const label = rawLabel
                .replace(/'{2,}/g, '')
                .replace(/<[^>]*>/g, '')
                .replace(/^#/, '')
                .trim();
            if (/\b(arc|saga)\b/i.test(label)) arcs.push({ name: label, start, end: start + count - 1 });
            start += count;
        }
        return arcs.length ? arcs : null;
    }

    // ------------------------------------------------------------- misc

    function parseDetailRoute(hash) {
        const m = /^#\/detail\/([^/?]+)\/([^/?]+)(?:\/([^?]*))?(?:\?(.*))?$/.exec(hash || '');
        if (!m) return null;
        const params = new URLSearchParams(m[4] || '');
        const season = params.get('season');
        return {
            type: decodeURIComponent(m[1]),
            id: decodeURIComponent(m[2]),
            videoId: m[3] ? decodeURIComponent(m[3]) : null,
            season: season !== null && season !== '' && !Number.isNaN(Number(season)) ? parseInt(season, 10) : null,
        };
    }

    function isAiring(videos, now) {
        const t = now || Date.now();
        return (videos || []).some((v) => {
            const r = Date.parse(v.released || '');
            return !Number.isNaN(r) && r > t - 21 * 24 * 3600 * 1000;
        });
    }

    function arcColor(name) {
        let hash = 0;
        for (const ch of String(name)) hash = (hash * 31 + ch.codePointAt(0)) | 0;
        return `hsl(${Math.abs(hash) % 360}, 55%, 42%)`;
    }

    function seasonRangeLabel(seasons) {
        const list = [...new Set(seasons)].filter((s) => s > 0).sort((a, b) => a - b);
        if (!list.length) return '';
        return list.length === 1 ? `S${list[0]}` : `S${list[0]}–S${list[list.length - 1]}`;
    }

    return {
        CLASSIFICATIONS, FILTER_LABELS, filterAdmits,
        decodeEntities, stripTags, normalizeTitle,
        aflNameVariants, parseAflShowIndex, matchAflSlug, parseAflEpisodes, aflPageMatches, parseSlugOverrides,
        buildMappingIndex, anchorRecord, resolveMalEpisode, buildAbsoluteIndex,
        parseJikanEpisodes, jikanTitles,
        classify, summarize,
        validateArcs, arcAt, parseWikipediaArcs,
        parseDetailRoute, isAiring, arcColor, seasonRangeLabel,
    };
})();

if (typeof module === 'object' && module && module.exports) {
    module.exports = AnimeFillerCheckerCore;
} else {
    (function startAnimeFillerChecker(Core) {
        'use strict';

        if (window.__animeFillerCheckerLoaded) return;
        window.__animeFillerCheckerLoaded = true;

        // `StremioEnhancedAPI` is a constant Stremio Enhanced puts in scope
        // around every plugin. Without it (e.g. pasted into a browser console)
        // the plugin still runs with default settings.
        const api = typeof StremioEnhancedAPI !== 'undefined' ? StremioEnhancedAPI : null;
        const log = {
            info: (msg) => (api ? api.logger.info(msg) : console.info('[AnimeFillerChecker]', msg)),
            warn: (msg) => (api ? api.logger.warn(msg) : console.warn('[AnimeFillerChecker]', msg)),
        };

        const URLS = {
            cinemeta: (id) => `https://v3-cinemeta.strem.io/meta/series/${encodeURIComponent(id)}.json`,
            kitsuMeta: (id) => `https://anime-kitsu.strem.fun/meta/series/${encodeURIComponent(id)}.json`,
            mapping: 'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-mini.json',
            aflIndex: 'https://www.animefillerlist.com/shows',
            aflShow: (slug) => `https://www.animefillerlist.com/shows/${slug}`,
            jikanAnime: (mal) => `https://api.jikan.moe/v4/anime/${mal}`,
            jikanEpisodes: (mal, page) => `https://api.jikan.moe/v4/anime/${mal}/episodes?page=${page}`,
            arcs: (mal) => `https://raw.githubusercontent.com/Nikola0Borisov/anime-filler-checker/main/data/arcs/${mal}.json`,
            wikiSearch: (q) => `https://en.wikipedia.org/w/api.php?action=opensearch&format=json&origin=*&limit=3&search=${encodeURIComponent(q)}`,
            wikiText: (page) => `https://en.wikipedia.org/w/api.php?action=parse&format=json&origin=*&prop=wikitext&page=${encodeURIComponent(page)}`,
        };

        const DAY = 24 * 3600 * 1000;
        const TTL = { mapping: 30 * DAY, aflIndex: 30 * DAY, finished: 7 * DAY, airing: 1 * DAY, meta: 1 * DAY };

        // ------------------------------------------------------ settings

        const DEFAULT_SETTINGS = { showBadges: true, showArcs: true, defaultFilter: 'all', slugOverrides: '' };
        const settings = { ...DEFAULT_SETTINGS };

        const SETTINGS_SCHEMA = [
            { key: 'showBadges', type: 'toggle', label: 'Show classification badges', description: 'Canon / Mixed / Filler / Recap pill on each episode.', defaultValue: true },
            { key: 'showArcs', type: 'toggle', label: 'Show story arcs', description: 'Arc pill on each episode, arc header rows, and the arc picker.', defaultValue: true },
            {
                key: 'defaultFilter', type: 'select', label: 'Default filter for new shows', defaultValue: 'all',
                options: Object.entries(Core.FILTER_LABELS).map(([value, label]) => ({ label, value })),
            },
            { key: 'slugOverrides', type: 'input', label: 'AnimeFillerList slug overrides', description: 'Fix a wrong or missing match: comma-separated show-id=slug pairs, e.g. tt0388629=one-piece, kitsu:11=naruto', defaultValue: '' },
        ];

        function asBool(value, fallback) {
            if (value === undefined || value === null || value === '') return fallback;
            if (typeof value === 'string') return value !== 'false';
            return !!value;
        }

        async function loadSettings() {
            if (!api) return;
            const read = async (key) => {
                try { return await api.getSetting(key); } catch (_) { return undefined; }
            };
            settings.showBadges = asBool(await read('showBadges'), true);
            settings.showArcs = asBool(await read('showArcs'), true);
            const filter = await read('defaultFilter');
            settings.defaultFilter = Core.FILTER_LABELS[filter] ? filter : 'all';
            const overrides = await read('slugOverrides');
            settings.slugOverrides = typeof overrides === 'string' ? overrides : '';
        }

        async function initSettings() {
            if (!api) return;
            try {
                await api.registerSettings(SETTINGS_SCHEMA);
            } catch (err) {
                log.warn('Could not register settings: ' + (err && err.message));
            }
            await loadSettings();
            try {
                api.onSettingsSaved(async () => {
                    const before = settings.slugOverrides;
                    await loadSettings();
                    if (before !== settings.slugOverrides && state.showId) reloadShow(true);
                    else scheduleRender();
                });
            } catch (_) { /* older client */ }
        }

        // --------------------------------------------------------- cache

        // Cache Storage instead of localStorage: the id mapping alone is far
        // larger than localStorage allows, and localStorage is Stremio's own.
        const CACHE_NAME = 'anime-filler-checker-v1';
        const cacheUrl = (key) => 'https://anime-filler-checker.invalid/' + encodeURIComponent(key);
        const memory = new Map();

        const cache = {
            async get(key, maxAge) {
                let entry = memory.get(key);
                if (!entry) {
                    try {
                        const c = await caches.open(CACHE_NAME);
                        const res = await c.match(cacheUrl(key));
                        if (res) entry = await res.json();
                    } catch (_) { /* no cache storage */ }
                    if (entry) memory.set(key, entry);
                }
                if (!entry) return undefined;
                if (maxAge != null && Date.now() - entry.t > maxAge) return undefined;
                return entry.v;
            },
            async set(key, value) {
                const entry = { t: Date.now(), v: value };
                memory.set(key, entry);
                try {
                    const c = await caches.open(CACHE_NAME);
                    await c.put(cacheUrl(key), new Response(JSON.stringify(entry), { headers: { 'content-type': 'application/json' } }));
                } catch (_) { /* memory only */ }
            },
            async remove(key) {
                memory.delete(key);
                try {
                    const c = await caches.open(CACHE_NAME);
                    await c.delete(cacheUrl(key));
                } catch (_) { /* ignore */ }
            },
        };

        async function cached(key, maxAge, produce) {
            const hit = await cache.get(key, maxAge);
            if (hit !== undefined) return hit;
            const value = await produce();
            if (value !== undefined) await cache.set(key, value);
            return value;
        }

        // ------------------------------------------------------- network

        class HttpError extends Error {
            constructor(status, url) {
                super(`HTTP ${status} for ${url}`);
                this.status = status;
            }
        }

        async function fetchWithTimeout(url, ms) {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), ms || 20000);
            try {
                const res = await fetch(url, { signal: ctrl.signal });
                if (!res.ok) throw new HttpError(res.status, url);
                return res;
            } finally {
                clearTimeout(timer);
            }
        }

        // Short, readable reason for the Summary Bar.
        function describe(err) {
            if (err instanceof HttpError) return err.status === 404 ? 'not found' : `server answered ${err.status}`;
            if (err && err.name === 'AbortError') return 'timed out';
            if (err instanceof TypeError) return 'could not be reached';
            return (err && err.message) || String(err);
        }

        const getJson = async (url, ms) => (await fetchWithTimeout(url, ms)).json();
        const getText = async (url, ms) => (await fetchWithTimeout(url, ms)).text();

        // Jikan allows about 3 requests a second; space them out and retry 429s.
        let jikanChain = Promise.resolve();
        function jikan(url) {
            const run = jikanChain.then(async () => {
                for (let attempt = 0; ; attempt++) {
                    try {
                        return await getJson(url, 15000);
                    } catch (err) {
                        if (err instanceof HttpError && err.status === 429 && attempt < 3) {
                            await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
                            continue;
                        }
                        throw err;
                    } finally {
                        await new Promise((r) => setTimeout(r, 400));
                    }
                }
            });
            jikanChain = run.catch(() => {});
            return run;
        }

        // ------------------------------------------------------- sources

        let mappingPromise = null;
        function loadMapping() {
            if (!mappingPromise) {
                mappingPromise = cached('mapping', TTL.mapping, async () => Core.buildMappingIndex(await getJson(URLS.mapping, 60000)))
                    .catch((err) => { mappingPromise = null; throw err; });
            }
            return mappingPromise;
        }

        async function loadMeta(id) {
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

        async function loadAflShow(slug, ttl) {
            return cached('afl:' + slug, ttl, async () => Core.parseAflEpisodes(await getText(URLS.aflShow(slug))));
        }

        async function loadJikanAnime(mal) {
            return cached('jikan:anime:' + mal, TTL.finished, async () => {
                const json = await jikan(URLS.jikanAnime(mal));
                const d = json && json.data;
                return d ? { titles: Core.jikanTitles(d), airing: !!d.airing } : null;
            });
        }

        async function loadJikanEpisodes(mal, ttl) {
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

        async function loadArcs(mal, names, ttl) {
            return cached('arcs:' + mal, ttl, async () => {
                try {
                    const data = await getJson(URLS.arcs(mal));
                    if (!Core.validateArcs(data).length) return { source: 'Arc data', arcs: data.arcs };
                    log.warn(`Arc data for MAL ${mal} failed validation; ignoring it.`);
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

        // ----------------------------------------------------- show data

        // Everything the UI needs for one show:
        //   byVideoId: videoId -> { classification, absolute, season, arc }
        async function buildShowData(showId, report) {
            const mapping = await loadMapping();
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
            report({ phase: 'loading' });

            const meta = await loadMeta(showId);
            if (!meta) throw new Error('Stremio metadata unavailable');
            const ttl = Core.isAiring(meta.videos) ? TTL.airing : TTL.finished;

            // Absolute Episode numbering.
            let absoluteOf;
            if (isKitsu) {
                let imdbAbsolute = null;
                if (imdbId) {
                    const [cine, anchorKitsu] = await Promise.all([
                        loadMeta(imdbId).catch(() => null),
                        anchor.kitsu ? loadMeta('kitsu:' + anchor.kitsu).catch(() => null) : null,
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
                const anchorKitsu = anchor.kitsu ? await loadMeta('kitsu:' + anchor.kitsu).catch(() => null) : null;
                const abs = Core.buildAbsoluteIndex(meta.videos, anchorKitsu && anchorKitsu.videos, imdbId);
                absoluteOf = (v) => abs(v.season, v.episode);
            }

            const regular = meta.videos.filter((v) => (isKitsu ? v.episode > 0 : v.season > 0 && v.episode > 0));
            const episodes = regular.map((v) => {
                const absolute = absoluteOf(v);
                const mal = isKitsu
                    ? { mal: kitsuRecord.mal, episode: v.episode }
                    : Core.resolveMalEpisode(records, v.season, v.episode, absolute);
                return { video: v, absolute, mal };
            });

            const errors = [];
            const malIds = [...new Set(episodes.map((e) => e.mal && e.mal.mal).filter(Boolean))];
            const malEpisodes = {};
            let afl = null;
            let arcs = { source: null, arcs: [] };

            const assemble = (final) => {
                const byVideoId = new Map();
                for (const e of episodes) {
                    const aflType = afl && e.absolute != null ? afl.episodes[e.absolute] : undefined;
                    const malEp = e.mal && malEpisodes[e.mal.mal] ? malEpisodes[e.mal.mal][e.mal.episode] : undefined;
                    byVideoId.set(e.video.id, {
                        classification: Core.classify(aflType, malEp),
                        absolute: e.absolute,
                        season: isKitsu ? (e.video.imdbSeason || 1) : e.video.season,
                        episode: e.video.episode,
                        arc: Core.arcAt(arcs.arcs, e.absolute),
                    });
                }
                return {
                    showId,
                    name: meta.name,
                    anchorMal: anchor.mal,
                    aflSlug: afl ? afl.slug : null,
                    malIds: Object.keys(malEpisodes).map(Number),
                    arcSource: arcs.source,
                    arcs: arcs.arcs,
                    byVideoId,
                    videos: meta.videos,
                    cacheKeys: ['meta:' + showId, afl ? 'afl:' + afl.slug : null, 'arcs:' + anchor.mal, ...malIds.map((m) => 'jikan:eps:' + m)].filter(Boolean),
                    hasData: !!afl || Object.keys(malEpisodes).length > 0,
                    complete: final,
                    errors: [...errors],
                };
            };

            // MAL titles help match AnimeFillerList, but Jikan is slow or down
            // often enough that nothing waits on it unless it has to.
            let jikanFailed = false;
            const animePromise = loadJikanAnime(anchor.mal).catch((err) => {
                jikanFailed = true;
                log.warn('Jikan anime lookup failed: ' + describe(err));
                return null;
            });
            const stremioNames = [meta.name, ...(meta.aliases || [])].filter(Boolean);

            // Primary Source.
            const loadPrimary = async () => {
                try {
                    const override = Core.parseSlugOverrides(settings.slugOverrides)[showId] || null;
                    const withYear = (titles) => (meta.year ? [...titles, ...titles.map((t) => `${t} ${meta.year}`)] : titles);
                    let titles = stremioNames;
                    let slug = override;
                    if (!slug) {
                        const index = await loadAflIndex(false);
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
                    const page = await loadAflShow(slug, ttl);
                    if (override || Core.aflPageMatches(page.title, withYear(titles))) afl = { slug, ...page };
                    else log.info(`AnimeFillerList page "${page.title}" (${slug}) does not match "${meta.name}"; not using it.`);
                } catch (err) {
                    errors.push('AnimeFillerList ' + describe(err) + '.');
                }
            };

            const loadStoryArcs = async () => {
                try {
                    arcs = await loadArcs(anchor.mal, stremioNames, ttl);
                } catch (err) {
                    errors.push('Story arcs ' + describe(err) + '.');
                }
            };

            await Promise.all([loadPrimary(), loadStoryArcs()]);
            report({ phase: 'partial', data: assemble(false) });

            // Secondary Source: every MAL entry this show's episodes fall into.
            await animePromise;
            if (jikanFailed) {
                errors.push('MyAnimeList (Jikan) is not responding; Recap labels are unavailable for now.');
            } else {
                for (const mal of malIds) {
                    try {
                        malEpisodes[mal] = await loadJikanEpisodes(mal, ttl);
                    } catch (err) {
                        errors.push('MyAnimeList ' + describe(err) + '.');
                        break; // Jikan is down or throttling; do not hammer it
                    }
                }
            }
            return assemble(true);
        }

        // ------------------------------------------------------- state

        const state = {
            showId: null,
            status: 'idle', // idle | none | loading | ready | error
            data: null,
            error: null,
            filter: 'all',
            arc: '',
            loadToken: 0,
            version: 0,
        };

        function filterKey(showId) { return 'animeFillerChecker:filter:' + showId; }

        function readFilter(showId) {
            try {
                const v = localStorage.getItem(filterKey(showId));
                if (v && Core.FILTER_LABELS[v]) return v;
            } catch (_) { /* ignore */ }
            return settings.defaultFilter;
        }

        function saveFilter(showId, filter) {
            try { localStorage.setItem(filterKey(showId), filter); } catch (_) { /* ignore */ }
        }

        async function reloadShow(force) {
            const showId = state.showId;
            const token = ++state.loadToken;
            if (force && state.data) {
                await Promise.all(state.data.cacheKeys.map((k) => cache.remove(k)));
                if (!state.data.aflSlug) await cache.remove('afl:index');
                state.data = { ...state.data, complete: false };
                state.version++;
            }
            state.status = state.data ? state.status : 'loading';
            state.error = null;
            scheduleRender();
            try {
                const accept = (data) => {
                    state.data = data;
                    state.version++;
                    state.status = data.hasData ? 'ready' : (data.complete ? 'error' : 'loading');
                    state.error = data.errors.length ? data.errors.join(' · ') : (data.hasData || !data.complete ? null : 'No episode data found for this show.');
                };
                const data = await buildShowData(showId, ({ phase, data: partial }) => {
                    if (token !== state.loadToken) return;
                    if (phase === 'loading' && state.status !== 'ready') state.status = 'loading';
                    if (phase === 'partial') accept(partial);
                    scheduleRender();
                });
                if (token !== state.loadToken) return;
                if (!data) {
                    state.status = 'none';
                    state.data = null;
                } else {
                    accept(data);
                    if (data.errors.length) log.warn(data.errors.join(' | '));
                }
            } catch (err) {
                if (token !== state.loadToken) return;
                log.warn('Loading failed: ' + (err && err.stack || err));
                state.status = state.data ? 'ready' : 'error';
                state.error = 'Could not load episode data: ' + describe(err) + '.';
            }
            scheduleRender();
        }

        function onRoute() {
            const route = Core.parseDetailRoute(location.hash);
            const showId = route && route.type === 'series' ? route.id : null;
            if (showId === state.showId) return route;
            state.showId = showId;
            state.data = null;
            state.error = null;
            state.arc = '';
            state.status = showId ? 'loading' : 'idle';
            if (showId) {
                state.filter = readFilter(showId);
                reloadShow(false);
            }
            return route;
        }

        // ---------------------------------------------------------- UI

        const STYLE_ID = 'anime-filler-checker-style';
        const CSS = `
.afc-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem .75rem;margin:.25rem 1rem .5rem;padding:.5rem .75rem;border-radius:.75rem;background:rgba(255,255,255,.06);font-size:.85rem;color:rgba(255,255,255,.85)}
.afc-counts,.afc-controls{display:flex;flex-wrap:wrap;align-items:center;gap:.4rem}
.afc-count{font-weight:600;white-space:nowrap}
.afc-count small{opacity:.7;font-weight:400}
.afc-chip{border:1px solid rgba(255,255,255,.2);background:transparent;color:inherit;border-radius:999px;padding:.2rem .65rem;font:inherit;cursor:pointer;white-space:nowrap}
.afc-chip:hover{background:rgba(255,255,255,.1)}
.afc-chip.afc-active{background:#7b5bf5;border-color:#7b5bf5;color:#fff}
.afc-chip:disabled{opacity:.5;cursor:default}
.afc-arc-select{max-width:16rem;border:1px solid rgba(255,255,255,.2);background:#1e1e2a;color:inherit;border-radius:999px;padding:.2rem .5rem;font:inherit}
.afc-note{flex-basis:100%;font-size:.75rem;opacity:.7}
.afc-note.afc-error{color:#ff9b9b;opacity:1}
.afc-badges{display:flex;flex-wrap:wrap;gap:.3rem;margin-top:.25rem}
.afc-pill{display:inline-block;padding:.05rem .45rem;border-radius:999px;font-size:.7rem;font-weight:700;line-height:1.4;color:#fff;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.afc-canon{color:#4ade80}.afc-mixed{color:#fbbf24}.afc-filler{color:#f87171}.afc-recap{color:#60a5fa}.afc-unknown{color:rgba(255,255,255,.6)}
.afc-pill.afc-canon{background:#2e9d5b;color:#fff}.afc-pill.afc-mixed{background:#c98a12;color:#fff}.afc-pill.afc-filler{background:#d14343;color:#fff}.afc-pill.afc-recap{background:#3b74e0;color:#fff}
.afc-arc-header{margin:.6rem 1rem .2rem;padding:.25rem .6rem;border-left:4px solid var(--afc-arc,#888);font-size:.8rem;font-weight:700;color:rgba(255,255,255,.85)}
.afc-arc-header span{font-weight:400;opacity:.65}
[data-afc-hidden]{display:none!important}
`;

        function ensureStyle() {
            if (document.getElementById(STYLE_ID)) return;
            const style = document.createElement('style');
            style.id = STYLE_ID;
            style.textContent = CSS;
            document.head.appendChild(style);
        }

        function el(tag, className, text) {
            const node = document.createElement(tag);
            if (className) node.className = className;
            if (text != null) node.textContent = text;
            return node;
        }

        const LABEL = { canon: 'Canon', mixed: 'Mixed', filler: 'Filler', recap: 'Recap', unknown: 'Unknown' };

        // Rows are `div.row-xxxxx` (CSS-module hashed) whose React component
        // receives the episode as `video`. Reading it from React's fiber is
        // exact; the visible "N. title" text is the fallback.
        function findRows() {
            const rows = [];
            for (const row of document.querySelectorAll('[class^="row-"], [class*=" row-"]')) {
                if (row.closest('.afc-bar')) continue;
                const video = videoOfRow(row);
                if (video) rows.push({ row, video });
            }
            return rows;
        }

        function videoOfRow(row) {
            const key = Object.keys(row).find((k) => k.startsWith('__reactFiber$'));
            let fiber = key ? row[key] : null;
            for (let i = 0; fiber && i < 6; i++, fiber = fiber.return) {
                const props = fiber.memoizedProps;
                if (props && props.video && typeof props.video.id === 'string') return props.video;
            }
            const title = row.querySelector('[class^="title-"], [class*=" title-"]');
            const m = title && /^(\d+)\.\s/.exec(title.textContent || '');
            if (!m || !state.data) return null;
            const route = Core.parseDetailRoute(location.hash);
            const episode = Number(m[1]);
            const seasons = [...new Set(state.data.videos.filter((v) => v.season > 0).map((v) => v.season))];
            const season = route && route.season != null ? route.season : (seasons.length === 1 ? seasons[0] : null);
            const found = state.data.videos.find((v) => v.episode === episode && (season == null ? true : v.season === season));
            return found ? { id: found.id } : null;
        }

        function infoOf(video) {
            return state.data ? state.data.byVideoId.get(video.id) : undefined;
        }

        function decorateRow(row, info) {
            const signature = info ? [settings.showBadges, settings.showArcs, info.classification, info.arc && info.arc.name].join('|') : '';
            const existing = row.querySelector(':scope .afc-badges');
            if (existing && existing.dataset.sig === signature) return;
            if (existing) existing.remove();
            if (!info) return;
            const pills = [];
            if (settings.showBadges && info.classification !== 'unknown') {
                pills.push(el('span', 'afc-pill afc-' + info.classification, LABEL[info.classification]));
            }
            if (settings.showArcs && info.arc) {
                const p = el('span', 'afc-pill', info.arc.name);
                p.style.background = Core.arcColor(info.arc.name);
                p.title = 'Story arc: ' + info.arc.name;
                pills.push(p);
            }
            if (!pills.length) return;
            const box = el('div', 'afc-badges');
            box.dataset.sig = signature;
            pills.forEach((p) => box.appendChild(p));
            const anchor = row.querySelector('[class^="info-"], [class*=" info-"]');
            if (anchor) anchor.appendChild(box);
        }

        function setHidden(row, hidden) {
            if (hidden) { if (!row.hasAttribute('data-afc-hidden')) row.setAttribute('data-afc-hidden', ''); }
            else if (row.hasAttribute('data-afc-hidden')) row.removeAttribute('data-afc-hidden');
        }

        function setArcHeader(row, arc) {
            const existing = row.querySelector(':scope > .afc-arc-header');
            const name = arc ? arc.name : '';
            if (existing && existing.dataset.arc === name) return;
            if (existing) existing.remove();
            if (!arc) return;
            const header = el('div', 'afc-arc-header', '▸ ' + arc.name + ' ');
            header.dataset.arc = name;
            header.style.setProperty('--afc-arc', Core.arcColor(arc.name));
            header.appendChild(el('span', null, `· Ep ${arc.start}–${arc.end === null ? 'ongoing' : arc.end}`));
            row.insertBefore(header, row.firstChild);
        }

        function arcOptions() {
            const data = state.data;
            if (!data || !data.arcs.length) return [];
            const seasonsByArc = new Map();
            for (const info of data.byVideoId.values()) {
                if (!info.arc) continue;
                const list = seasonsByArc.get(info.arc.name) || [];
                list.push(info.season);
                seasonsByArc.set(info.arc.name, list);
            }
            return data.arcs
                .filter((a) => seasonsByArc.has(a.name))
                .map((a) => ({ value: a.name, label: `${a.name} · ${Core.seasonRangeLabel(seasonsByArc.get(a.name))}` }));
        }

        function renderBar(list, rows, visibleCount) {
            let bar = document.querySelector('.afc-bar');
            const show = state.status === 'loading' || state.status === 'ready' || state.status === 'error';
            if (!show || !list) {
                if (bar) bar.remove();
                return;
            }
            if (!bar || bar.nextElementSibling !== list) {
                if (bar) bar.remove();
                bar = el('div', 'afc-bar');
                bar.addEventListener('click', onBarClick);
                bar.addEventListener('change', onBarChange);
                list.parentElement.insertBefore(bar, list);
            }

            const data = state.data;
            const arcs = settings.showArcs ? arcOptions() : [];
            const signature = JSON.stringify([state.version, state.status, state.error, state.filter, state.arc, data && data.showId, data && data.complete, settings.showArcs, visibleCount, rows.length, arcs.length]);
            if (bar.dataset.sig === signature) return;
            bar.dataset.sig = signature;
            bar.textContent = '';

            const counts = el('div', 'afc-counts');
            if (state.status === 'loading' && !data) {
                counts.appendChild(el('span', 'afc-count afc-unknown', 'Checking filler data…'));
            } else if (data && data.hasData) {
                const sum = Core.summarize([...data.byVideoId.values()].map((i) => i.classification));
                for (const c of ['canon', 'mixed', 'filler', 'recap']) {
                    if (!sum[c] && c !== 'canon') continue;
                    const span = el('span', 'afc-count afc-' + c, `${LABEL[c]} ${sum[c]}`);
                    counts.appendChild(span);
                }
                if (sum.unknown) counts.appendChild(el('span', 'afc-count afc-unknown', `${sum.unknown} unknown`));
                counts.title = `Whole show (${data.byVideoId.size} episodes, specials excluded)`;
            }
            bar.appendChild(counts);

            const controls = el('div', 'afc-controls');
            const usable = !!(data && data.hasData);
            for (const [value, label] of Object.entries(Core.FILTER_LABELS)) {
                const chip = el('button', 'afc-chip' + (state.filter === value ? ' afc-active' : ''), label);
                chip.type = 'button';
                chip.dataset.filter = value;
                chip.disabled = !usable;
                controls.appendChild(chip);
            }
            if (arcs.length) {
                const select = el('select', 'afc-arc-select');
                select.appendChild(new Option('All arcs', ''));
                for (const a of arcs) select.appendChild(new Option(a.label, a.value));
                select.value = state.arc;
                select.title = 'Show one story arc (within the season open below)';
                controls.appendChild(select);
            }
            const busy = state.status === 'loading' || !!(data && !data.complete);
            const refresh = el('button', 'afc-chip', busy ? 'Loading…' : 'Refresh');
            refresh.type = 'button';
            refresh.dataset.action = 'refresh';
            refresh.disabled = busy;
            controls.appendChild(refresh);
            bar.appendChild(controls);

            const notes = [];
            if (data && data.hasData) {
                const sources = [];
                if (data.aflSlug) sources.push('AnimeFillerList');
                if (data.malIds.length) sources.push('MyAnimeList');
                if (data.arcSource && data.arcs.length) sources.push('arcs: ' + data.arcSource);
                notes.push('Sources: ' + sources.join(', ') + (data.complete ? '' : ' · checking MyAnimeList…'));
                if (rows.length && !visibleCount) {
                    if (state.arc) {
                        const opt = arcs.find((a) => a.value === state.arc);
                        notes.push(`No episodes of this arc in this season${opt ? ` — it is in ${opt.label.split(' · ').pop()}` : ''}.`);
                    } else {
                        notes.push('No episodes in this season match the filter.');
                    }
                }
            }
            if (notes.length) bar.appendChild(el('div', 'afc-note', notes.join(' · ')));
            if (state.error) bar.appendChild(el('div', 'afc-note afc-error', state.error));
        }

        function onBarClick(event) {
            const target = event.target.closest('button');
            if (!target || target.disabled) return;
            event.preventDefault();
            event.stopPropagation();
            if (target.dataset.action === 'refresh') {
                reloadShow(true);
                return;
            }
            if (target.dataset.filter) {
                state.filter = target.dataset.filter;
                saveFilter(state.showId, state.filter);
                scheduleRender();
            }
        }

        function onBarChange(event) {
            if (!event.target.classList.contains('afc-arc-select')) return;
            state.arc = event.target.value;
            scheduleRender();
        }

        function render() {
            ensureStyle();
            onRoute();
            const rows = state.showId ? findRows() : [];
            const list = rows.length ? rows[0].row.parentElement : null;

            let visibleCount = 0;
            let previousArc = null;
            for (const { row, video } of rows) {
                const info = infoOf(video);
                decorateRow(row, info);
                const admitted = !info || state.status !== 'ready' && state.status !== 'error'
                    ? true
                    : Core.filterAdmits(state.filter, info.classification) &&
                      (!state.arc || !settings.showArcs || (info.arc && info.arc.name === state.arc));
                setHidden(row, !admitted);
                let header = null;
                if (admitted) {
                    visibleCount++;
                    const arc = settings.showArcs && info ? info.arc : null;
                    if (arc && arc !== previousArc) header = arc;
                    previousArc = arc;
                }
                setArcHeader(row, header);
            }
            renderBar(list, rows, visibleCount);
        }

        let renderQueued = false;
        function scheduleRender() {
            if (renderQueued) return;
            renderQueued = true;
            setTimeout(() => {
                renderQueued = false;
                try { render(); } catch (err) { log.warn('Render failed: ' + (err && err.stack || err)); }
            }, 80);
        }

        const isOurs = (node) => node.nodeType === 1 && (
            (typeof node.className === 'string' && node.className.startsWith('afc-')) || node.id === STYLE_ID
        );

        const observer = new MutationObserver((mutations) => {
            for (const m of mutations) {
                const nodes = [...m.addedNodes, ...m.removedNodes];
                if (nodes.length && nodes.every(isOurs)) continue;
                if (m.target.nodeType === 1 && m.target.closest && m.target.closest('.afc-bar')) continue;
                scheduleRender();
                return;
            }
        });

        // Debug handle for the console.
        window.AnimeFillerChecker = {
            core: Core,
            state,
            refresh: () => reloadShow(true),
            clearCache: async () => { memory.clear(); try { await caches.delete(CACHE_NAME); } catch (_) { /* ignore */ } },
        };

        (async () => {
            await initSettings();
            observer.observe(document.body, { childList: true, subtree: true });
            window.addEventListener('hashchange', scheduleRender);
            scheduleRender();
            log.info('Loaded.');
        })();
    })(AnimeFillerCheckerCore);
}
