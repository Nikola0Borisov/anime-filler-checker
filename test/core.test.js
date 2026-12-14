'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Core = require('../src/core.js');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
const json = (name) => JSON.parse(fixture(name));

test('classify merges Primary and Secondary Source', () => {
    assert.equal(Core.classify('canon', { filler: false, recap: true }), 'recap', 'recap beats AnimeFillerList');
    assert.equal(Core.classify('filler', { filler: true, recap: true }), 'recap');
    assert.equal(Core.classify('mixed', { filler: true, recap: false }), 'mixed', 'AnimeFillerList wins otherwise');
    assert.equal(Core.classify('canon', { filler: true, recap: false }), 'canon');
    assert.equal(Core.classify(undefined, { filler: true, recap: false }), 'filler');
    assert.equal(Core.classify(undefined, { filler: false, recap: false }), 'canon');
    assert.equal(Core.classify(undefined, undefined), 'unknown');
});

test('parseAflEpisodes reads the real Naruto page', () => {
    const page = Core.parseAflEpisodes(fixture('afl-naruto.html'));
    assert.equal(page.title, 'Naruto');
    assert.equal(page.episodes[1], 'canon');
    assert.equal(page.episodes[7], 'mixed');
    assert.equal(page.episodes[26], 'filler');
    assert.equal(page.episodes[220], 'mixed');
    assert.equal(page.episodes[31], undefined);
});

test('parseAflEpisodes understands the mixed_canon/filler class token', () => {
    const page = Core.parseAflEpisodes(fixture('afl-one-piece-rows.html'));
    assert.equal(page.title, 'One Piece');
    assert.deepEqual(page.episodes, { 45: 'mixed', 46: 'mixed', 47: 'mixed' });
});

test('matchAflSlug matches exact titles and refuses to guess', () => {
    const index = Core.parseAflShowIndex(fixture('afl-shows.html'));
    assert.ok(index.length > 20);
    assert.equal(Core.matchAflSlug(index, ['Naruto']), 'naruto');
    assert.equal(Core.matchAflSlug(index, ['Naruto Shippuden']), 'naruto-shippuden');
    assert.equal(Core.matchAflSlug(index, ['One Piece']), 'one-piece');
    assert.equal(Core.matchAflSlug(index, ['Attack on Titan']), 'attack-titan', 'outside-parenthesis variant');
    assert.equal(Core.matchAflSlug(index, ['Shingeki no Kyojin']), 'attack-titan', 'inside-parenthesis variant');
    assert.equal(Core.matchAflSlug(index, ['Bleach']), 'bleach');
    assert.equal(Core.matchAflSlug(index, ['Boruto: Naruto Next Generations']), 'boruto-naruto-next-generations');
    assert.equal(Core.matchAflSlug(index, ['Hunter x Hunter'], '2011'), 'hunter-x-hunter', 'year disambiguates');
    assert.equal(Core.matchAflSlug(index, ['Hunter x Hunter']), 'hunter-x-hunter-1999', 'without a year only the exact whole name matches');
    assert.equal(Core.matchAflSlug(index, ['Naruto'], '2002'), 'naruto', 'a year that matches nothing is ignored');
    assert.equal(Core.matchAflSlug(index, ['Naru']), null);
    assert.equal(Core.matchAflSlug(index, []), null);
});

test('aflPageMatches rejects pages the index mislinked', () => {
    // The real index links "Attack on Titan Films" to /shows/digimon-frontier.
    assert.equal(Core.aflPageMatches('Digimon Frontier', ['Attack on Titan Films']), false);
    assert.equal(Core.aflPageMatches('Attack on Titan', ['Attack on Titan', 'Shingeki no Kyojin']), true);
    assert.equal(Core.aflPageMatches('Hunter x Hunter (2011)', ['Hunter x Hunter 2011']), true);
    assert.equal(Core.aflPageMatches(null, ['Naruto']), false);
});

test('parseSlugOverrides', () => {
    assert.deepEqual(Core.parseSlugOverrides('tt0388629=one-piece, kitsu:11 = naruto\nbad entry'), {
        'tt0388629': 'one-piece',
        'kitsu:11': 'naruto',
    });
    assert.deepEqual(Core.parseSlugOverrides(''), {});
});

test('mapping index, anchor and MAL episode resolution', () => {
    const map = Core.buildMappingIndex(json('fribb-subset.json'));

    const op = map.imdb.tt0388629;
    assert.equal(Core.anchorRecord(op).mal, 21);
    assert.deepEqual(Core.resolveMalEpisode(op, 21, 5, 1000), { mal: 21, episode: 1000 });

    // Attack on Titan: one MAL entry per season, season 3 split in two.
    const aot = map.imdb.tt2560140;
    assert.equal(Core.anchorRecord(aot).mal, 16498);
    assert.deepEqual(Core.resolveMalEpisode(aot, 1, 5, 5), { mal: 16498, episode: 5 });
    assert.deepEqual(Core.resolveMalEpisode(aot, 3, 12, 49), { mal: 35760, episode: 12 });
    assert.deepEqual(Core.resolveMalEpisode(aot, 3, 15, 52), { mal: 38524, episode: 3 });
    assert.ok(!aot.some((r) => r.season === 0), 'specials dropped');

    // Fairy Tail: absolute offsets without a season.
    const ft = map.imdb.tt1528406;
    assert.equal(Core.anchorRecord(ft).mal, 6702);
    assert.deepEqual(Core.resolveMalEpisode(ft, 5, 3, 200), { mal: 22043, episode: 25 });
    assert.deepEqual(Core.resolveMalEpisode(ft, 8, 1, 290), { mal: 35972, episode: 13 });

    // Bleach: the original series has only a TMDB season, so it is absolute.
    assert.deepEqual(Core.resolveMalEpisode(map.imdb.tt0434665, 4, 2, 65), { mal: 269, episode: 65 });

    assert.equal(map.kitsu[12].mal, 21);
    assert.equal(map.kitsu[12].imdb, 'tt0388629');
});

test('absolute numbering uses the Kitsu mapping where Cinemeta drifts (One Piece)', () => {
    const abs = Core.buildAbsoluteIndex(json('cinemeta-one-piece.json'), json('kitsu-one-piece.json'), 'tt0388629');
    // Verified against AnimeFillerList titles: S21E1 is episode 892, S21E109 is 1000.
    assert.equal(abs(1, 1), 1);
    assert.equal(abs(14, 19), 500);
    assert.equal(abs(21, 1), 892);
    assert.equal(abs(21, 109), 1000);
    assert.equal(abs(22, 65), 1150);
    assert.equal(abs(0, 3), null, 'specials have no absolute number');

    const naive = Core.buildAbsoluteIndex(json('cinemeta-one-piece.json'), [], 'tt0388629');
    // TVDB has no entry for crossover episode 590, so summing seasons is one off after it.
    assert.equal(naive(21, 1), 891, 'summing season lengths alone is one off for One Piece');
});

test('absolute numbering falls back to summing seasons (Attack on Titan)', () => {
    const abs = Core.buildAbsoluteIndex(json('cinemeta-aot.json'), [], 'tt2560140');
    assert.equal(abs(1, 25), 25);
    assert.equal(abs(2, 1), 26);
    assert.equal(abs(3, 1), 38);
    assert.equal(abs(4, 30), 89);
});

test('parseJikanEpisodes', () => {
    const eps = Core.parseJikanEpisodes([
        { data: [{ mal_id: 1, filler: false, recap: false }, { mal_id: 2, filler: true, recap: false }] },
        { data: [{ mal_id: 101, filler: false, recap: true }] },
    ]);
    assert.deepEqual(eps, { 1: { filler: false, recap: false }, 2: { filler: true, recap: false }, 101: { filler: false, recap: true } });
});

test('validateArcs and arcAt', () => {
    const good = { arcs: [{ name: 'A', start: 1, end: 10 }, { name: 'B', start: 15, end: null }] };
    assert.deepEqual(Core.validateArcs(good), []);
    assert.equal(Core.arcAt(good.arcs, 5).name, 'A');
    assert.equal(Core.arcAt(good.arcs, 12), null, 'gaps allowed');
    assert.equal(Core.arcAt(good.arcs, 9999).name, 'B', 'open-ended last arc');
    assert.equal(Core.arcAt(good.arcs, null), null);

    assert.ok(Core.validateArcs({ arcs: [{ name: 'A', start: 1, end: 10 }, { name: 'B', start: 10, end: 12 }] }).length, 'overlap');
    assert.ok(Core.validateArcs({ arcs: [{ name: 'A', start: 1, end: null }, { name: 'B', start: 20, end: 30 }] }).length, 'open not last');
    assert.ok(Core.validateArcs({ arcs: [{ name: '', start: 1, end: 2 }] }).length, 'no name');
    assert.ok(Core.validateArcs({}).length);
});

test('every bundled arc file is valid', () => {
    const dir = path.join(__dirname, '..', 'data', 'arcs');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    assert.ok(files.length >= 9, 'at least the nine launch shows');
    for (const file of files) {
        const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
        assert.deepEqual(Core.validateArcs(data), [], file);
        assert.equal(`${data.mal_id}.json`, file, `${file}: file name must be the MAL id`);
    }
});

test('parseWikipediaArcs only keeps rows labelled arc or saga', () => {
    const text = [
        '{{Series overview',
        '| color1 = #000 | link1 = #East Blue | title1 = East Blue saga | episodes1 = 61',
        '| color2 = #111',
        '| link2 = #s2 | title2 = Season 2 | episodes2 = 10',
        '| link3 = #s3 | title3 = [[Alabasta Arc|Alabasta]] arc | episodes3 = 5',
        '}}',
    ].join('\n');
    assert.deepEqual(Core.parseWikipediaArcs(text), [
        { name: 'East Blue saga', start: 1, end: 61 },
        { name: 'Alabasta arc', start: 72, end: 76 },
    ]);
    assert.equal(Core.parseWikipediaArcs('{{Series overview\n| title1 = Season 1 | episodes1 = 12\n}}'), null);
    assert.equal(Core.parseWikipediaArcs('no table'), null);
});

test('summarize, isAiring, normalizeTitle', () => {
    assert.deepEqual(Core.summarize(['canon', 'canon', 'filler', 'weird']), { canon: 2, mixed: 0, filler: 1, recap: 0, unknown: 1 });
    const now = Date.parse('2026-12-14');
    assert.equal(Core.isAiring([{ released: '2026-12-10' }], now), true);
    assert.equal(Core.isAiring([{ released: '2020-01-01' }], now), false);
    assert.equal(Core.normalizeTitle('Hunter × Hunter (2011)'), 'hunter x hunter 2011');
    assert.equal(Core.normalizeTitle('Pokémon: Ash &amp; Pikachu'), 'pokemon ash and pikachu');
});

test('parseStreamId accepts episodes of shows only', () => {
    assert.deepEqual(Core.parseStreamId('series', 'tt0388629:21:1'), { showId: 'tt0388629', videoId: 'tt0388629:21:1' });
    assert.deepEqual(Core.parseStreamId('series', 'kitsu:12:1000'), { showId: 'kitsu:12', videoId: 'kitsu:12:1000' });
    assert.deepEqual(Core.parseStreamId('anime', 'kitsu:12:5'), { showId: 'kitsu:12', videoId: 'kitsu:12:5' });
    assert.equal(Core.parseStreamId('movie', 'tt0111161'), null);
    assert.equal(Core.parseStreamId('series', 'tt0388629'), null);
    assert.equal(Core.parseStreamId('series', 'kitsu:12'), null);
    assert.equal(Core.parseStreamId('series', 'yt_id:abc'), null);
});

test('config survives the install URL and falls back to defaults', () => {
    const config = { arcs: false, overrides: 'tt0388629=one-piece, kitsu:11=naruto' };
    assert.deepEqual(Core.decodeConfig(Core.encodeConfig(config)), config);
    assert.deepEqual(Core.decodeConfig(''), Core.DEFAULT_CONFIG);
    assert.deepEqual(Core.decodeConfig('not base64 json!'), Core.DEFAULT_CONFIG);
    assert.deepEqual(Core.decodeConfig(Core.encodeConfig({ arcs: 'yes', overrides: 5 })), Core.DEFAULT_CONFIG, 'wrong types ignored');
    assert.doesNotMatch(Core.encodeConfig(config), /[+/=]/, 'URL-safe');
});

const SHOW = {
    name: 'Naruto',
    link: 'https://www.animefillerlist.com/shows/naruto',
    hasData: true,
    complete: true,
    errors: [],
    episodes: [
        { absolute: 25, classification: 'canon', label: 'S1E25' },
        { absolute: 26, classification: 'filler', label: 'S1E26' },
        { absolute: 27, classification: 'recap', label: 'S2E1' },
        { absolute: 28, classification: 'mixed', label: 'S2E2' },
    ],
};

test('nextWatchable skips Filler and Recap', () => {
    assert.equal(Core.nextWatchable(SHOW.episodes, 26).absolute, 28);
    assert.equal(Core.nextWatchable(SHOW.episodes, 28), null);
    assert.equal(Core.nextWatchable(SHOW.episodes, null), null);
});

test('infoRow describes one episode', () => {
    const arc = { name: 'Chūnin Exams', start: 20, end: 67 };
    const filler = Core.infoRow(SHOW, { classification: 'filler', absolute: 26, label: 'S1E26', arc }, Core.DEFAULT_CONFIG);
    assert.equal(filler.name, '🔴 FILLER');
    assert.equal(filler.externalUrl, SHOW.link);
    assert.equal(filler.title, filler.description);
    assert.match(filler.description, /^Filler · episode 26$/m);
    assert.match(filler.description, /Chūnin Exams \(ep 20–67\)/);
    assert.match(filler.description, /Next canon: S2E2 \(ep 28\)/);

    const noArcs = Core.infoRow(SHOW, { classification: 'canon', absolute: 25, label: 'S1E25', arc }, { arcs: false, overrides: '' });
    assert.equal(noArcs.name, '🟢 CANON');
    assert.doesNotMatch(noArcs.description, /Chūnin/);
    assert.doesNotMatch(noArcs.description, /Next canon/, 'only Filler and Recap point onward');

    const unlisted = Core.infoRow(SHOW, undefined, Core.DEFAULT_CONFIG);
    assert.equal(unlisted.name, '⚪ NOT LISTED');

    const loading = Core.infoRow({ ...SHOW, hasData: false, complete: false, episodes: [] }, undefined, Core.DEFAULT_CONFIG);
    assert.match(loading.description, /Still checking/);

    const partial = Core.infoRow({ ...SHOW, complete: false }, { classification: 'canon', absolute: 25, label: 'S1E25' }, Core.DEFAULT_CONFIG);
    assert.match(partial.description, /Still checking MyAnimeList/);

    assert.equal(Core.infoRow({ ...SHOW, hasData: false }, undefined, Core.DEFAULT_CONFIG), null, 'no data and nothing wrong: no row');
    const failed = Core.infoRow({ ...SHOW, hasData: false, errors: ['AnimeFillerList timed out.'] }, undefined, Core.DEFAULT_CONFIG);
    assert.match(failed.description, /⚠ AnimeFillerList timed out\./);
    assert.equal(Core.infoRow(null, undefined, Core.DEFAULT_CONFIG), null);
});
