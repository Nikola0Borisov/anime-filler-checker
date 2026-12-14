'use strict';

/*
 * Pure functions: parsing, matching, numbering, merging, and turning a
 * Classification into the stream-list info row. No network, no server.
 * Unit-tested with `node --test`.
 *
 * Vocabulary (see CONTEXT.md): Classification, Canon, Mixed, Filler, Recap,
 * Unknown, Primary Source (AnimeFillerList), Secondary Source (MyAnimeList),
 * Anime Match, Absolute Episode, Story Arc, Info Row.
 */

const CLASSIFICATIONS = ['canon', 'mixed', 'filler', 'recap', 'unknown'];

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


function isAiring(videos, now) {
    const t = now || Date.now();
    return (videos || []).some((v) => {
        const r = Date.parse(v.released || '');
        return !Number.isNaN(r) && r > t - 21 * 24 * 3600 * 1000;
    });
}

// ------------------------------------------------------------ addon

// A stream request names one episode: `tt0388629:21:1` (Cinemeta) or
// `kitsu:12:1000` (Kitsu addon). Returns the show it belongs to, or null for
// anything that is not an episode of a show.
function parseStreamId(type, id) {
    if (type !== 'series' && type !== 'anime') return null;
    let m = /^(tt\d+):(\d+):(\d+)$/.exec(id || '');
    if (m) return { showId: m[1], videoId: id };
    m = /^(kitsu:\d+):(\d+)$/.exec(id || '');
    if (m) return { showId: m[1], videoId: id };
    return null;
}

const DEFAULT_CONFIG = Object.freeze({ arcs: true, overrides: '' });

// The user's settings travel in the install URL, as base64url JSON:
// https://host/<config>/manifest.json. Anything unreadable means defaults.
function decodeConfig(text) {
    const config = { ...DEFAULT_CONFIG };
    if (!text) return config;
    let raw;
    try {
        raw = JSON.parse(Buffer.from(String(text), 'base64url').toString('utf8'));
    } catch (_) {
        return config;
    }
    if (raw && typeof raw === 'object') {
        if (typeof raw.arcs === 'boolean') config.arcs = raw.arcs;
        if (typeof raw.overrides === 'string') config.overrides = raw.overrides.slice(0, 4000);
    }
    return config;
}

function encodeConfig(config) {
    return Buffer.from(JSON.stringify({ ...DEFAULT_CONFIG, ...config }), 'utf8').toString('base64url');
}

// The first Canon or Mixed episode after `absolute`, in broadcast order.
// `episodes` is the show's list sorted by Absolute Episode.
function nextWatchable(episodes, absolute) {
    if (absolute == null) return null;
    return (episodes || []).find((e) => e.absolute > absolute && (e.classification === 'canon' || e.classification === 'mixed')) || null;
}

const LABEL = { canon: 'Canon', mixed: 'Mixed', filler: 'Filler', recap: 'Recap', unknown: 'Not listed' };
const MARK = { canon: '🟢', mixed: '🟡', filler: '🔴', recap: '🔵', unknown: '⚪' };

// The Info Row for one episode, as a Stremio stream object, or null when there
// is nothing to say (no Anime Match, or no data at all yet).
//   show: { name, link, complete, errors, hasData, episodes }
//   info: { classification, absolute, label, arc } | undefined
function infoRow(show, info, config) {
    if (!show) return null;
    const lines = [];
    let name;
    if (!show.hasData) {
        if (show.complete && !show.errors.length) return null;
        name = '⏳ Filler check';
        lines.push(show.complete ? 'Filler data unavailable right now.' : 'Still checking filler data. Reopen this episode in a moment.');
    } else {
        const c = (info && info.classification) || 'unknown';
        name = `${MARK[c]} ${LABEL[c].toUpperCase()}`;
        lines.push(c === 'unknown'
            ? 'No filler data for this episode yet.'
            : `${LABEL[c]}${info.absolute != null ? ` · episode ${info.absolute}` : ''}`);
        if (config.arcs && info && info.arc) {
            lines.push(`📖 ${info.arc.name} (ep ${info.arc.start}–${info.arc.end === null ? 'ongoing' : info.arc.end})`);
        }
        if (c === 'filler' || c === 'recap') {
            const next = nextWatchable(show.episodes, info.absolute);
            if (next) lines.push(`⏭ Next canon: ${next.label} (ep ${next.absolute})`);
        }
        if (!show.complete) lines.push('⏳ Still checking MyAnimeList for Recap labels.');
    }
    for (const err of show.errors) lines.push('⚠ ' + err);
    const text = lines.join('\n');
    return {
        name,
        title: text,
        description: text,
        externalUrl: show.link,
    };
}

module.exports = {
    CLASSIFICATIONS,
    decodeEntities, stripTags, normalizeTitle,
    aflNameVariants, parseAflShowIndex, matchAflSlug, parseAflEpisodes, aflPageMatches, parseSlugOverrides,
    buildMappingIndex, anchorRecord, resolveMalEpisode, buildAbsoluteIndex,
    parseJikanEpisodes, jikanTitles,
    classify, summarize,
    validateArcs, arcAt, parseWikipediaArcs,
    isAiring,
    parseStreamId, DEFAULT_CONFIG, decodeConfig, encodeConfig, nextWatchable, infoRow,
};
