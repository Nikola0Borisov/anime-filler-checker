# Anime Filler Checker

A [Stremio Enhanced](https://github.com/REVENGE977/stremio-enhanced) plugin that shows which anime episodes are worth watching, right in Stremio's episode list.

<img src="docs/screenshot.png" alt="Naruto's episode list in Stremio with Canon and story-arc badges, the Summary Bar with counts and filter chips, and an arc header" width="300" align="right">

- **Badges**: every episode is tagged **Canon**, **Mixed**, **Filler** or **Recap**, using [AnimeFillerList](https://www.animefillerlist.com) with [MyAnimeList](https://myanimelist.net) (via [Jikan](https://jikan.moe)) merged in.
- **Summary & Filter Bar**: per-show counts and quick filter chips right above the episode list: **All**, **Hide Filler**, **Canon Only**, **Filler Only** and **Refresh**.
- **Story arcs**: an arc pill on every episode, a header row where each arc starts, and an arc picker that combines with the filters ("Chūnin Exams" + "Hide Filler").

It does nothing on shows that aren't anime.

<br clear="right">

## Install

1. Install [Stremio Enhanced](https://github.com/REVENGE977/stremio-enhanced/releases).
2. Download `anime-filler-checker.plugin.js` from the [latest release](https://github.com/Nikola0Borisov/anime-filler-checker/releases/latest).
3. In Stremio Enhanced, open **Settings → Plugins → Open plugins folder** and put the file there. The folder is:
   - Linux: `~/.config/stremio-enhanced/plugins/`
   - Windows: `%APPDATA%\stremio-enhanced\plugins\`
   - macOS: `~/Library/Application Support/stremio-enhanced/plugins/`
4. Reload (Ctrl+R) and turn **Anime Filler Checker** on in **Settings → Plugins**.

Stremio Enhanced checks the `@updateUrl` in the plugin header and offers updates when a new version is published here.

## What the labels mean

| Badge | Meaning | Comes from |
|---|---|---|
| **Canon** | Adapts the source material, including anime-original story the show treats as canon | AnimeFillerList "Manga Canon" and "Anime Canon"; MyAnimeList when AnimeFillerList has no data |
| **Mixed** | Part canon, part filler | AnimeFillerList "Mixed Canon/Filler" only |
| **Filler** | Not based on the source material | AnimeFillerList; MyAnimeList's filler flag when AnimeFillerList has no data |
| **Recap** | Mostly replays earlier episodes | MyAnimeList's recap flag only. It overrides AnimeFillerList, which lists recaps as filler |
| *(none)* | Neither source knows this episode yet | Counted as Canon by the filters, so nothing is hidden by mistake |

Specials (Stremio's season 0) never get a badge.

## Filters

| Chip | Shows |
|---|---|
| All | Everything |
| Hide Filler | Canon, Mixed and unlabelled episodes |
| Canon Only | Canon and unlabelled episodes |
| Filler Only | Filler and Recap, exactly what Hide Filler hides |
| Refresh | Fetches this show's data again, ignoring the cache |

The chip you pick is remembered **per show**. Hidden episodes are removed from the list, not dimmed.

The arc picker narrows the list to one arc within the season you have open. Stremio's seasons don't follow the story, so each arc is listed with the seasons it covers ("Pain's Assault · S8–S9").

## Settings

In **Settings → Plugins → Anime Filler Checker**:

- **Show classification badges**: on or off.
- **Show story arcs**: arc pills, arc headers and the arc picker.
- **Default filter for new shows**.
- **AnimeFillerList slug overrides**: fixes a wrong or missing match, e.g. `tt0388629=one-piece, kitsu:11=naruto`. The slug is the last part of the show's AnimeFillerList URL.

## How it works

1. **Which anime is this?** Stremio identifies a show by IMDb id (`tt0409591`) or Kitsu id (`kitsu:11`). The [Fribb anime-lists](https://github.com/Fribb/anime-lists) mapping turns that into MyAnimeList ids, including which TV season each MyAnimeList entry covers. A show that isn't in the mapping is left alone.
2. **Which episode is this?** AnimeFillerList and story arcs count episodes from 1 across the whole show. Stremio's metadata (Cinemeta) splits long shows into TVDB seasons, and TVDB doesn't always list every episode. One Piece's crossover episode 590 is missing there, so adding up the earlier seasons puts every One Piece badge after 590 one episode off (season 21 episode 1 would be labelled as 891 instead of 892). The plugin uses the [Kitsu addon's](https://anime-kitsu.strem.fun) exact season/episode-to-episode mapping where it exists, and adds up season lengths only where it doesn't.
3. **AnimeFillerList** has no ids, only URLs. The plugin matches the show by exact title, using Stremio's name and MyAnimeList's titles plus the year to tell remakes apart. If no title matches exactly, it uses MyAnimeList only rather than guess. AnimeFillerList's own show index links some shows to the wrong page, so the plugin also checks the title on the page it fetched before trusting it.
4. **MyAnimeList** (through Jikan) supplies Recap, and fills in episodes AnimeFillerList doesn't cover. Jikan is slow or down fairly often, so AnimeFillerList and arcs appear first and MyAnimeList data is merged in when it arrives.
5. **Caching**: everything is cached in the browser's Cache Storage. Show data is kept for 7 days for finished shows, 1 day for airing ones; the id mapping and AnimeFillerList's show index for 30 days.

## Story arcs

Arcs come from the JSON files in [`data/arcs/`](data/arcs), one per show, named after the show's first MyAnimeList id. The plugin downloads them from this repository, so arcs can be fixed or added without a plugin update.

Included so far:

| Show | File | Checked against |
|---|---|---|
| One Piece | [`21.json`](data/arcs/21.json) | One Piece Wiki |
| Naruto | [`20.json`](data/arcs/20.json) | Narutopedia |
| Naruto Shippuden | [`1735.json`](data/arcs/1735.json) | Narutopedia |
| Boruto: Naruto Next Generations | [`34566.json`](data/arcs/34566.json) | Narutopedia |
| Fairy Tail | [`6702.json`](data/arcs/6702.json) | Fairy Tail Wiki |
| Black Clover | [`34572.json`](data/arcs/34572.json) | Black Clover Wiki |
| Bleach | [`269.json`](data/arcs/269.json) | Not yet checked; compiled by hand |
| Dragon Ball Z | [`813.json`](data/arcs/813.json) | Not yet checked; compiled by hand |
| Hunter x Hunter (2011) | [`11061.json`](data/arcs/11061.json) | Not yet checked; compiled by hand |

For other shows the plugin looks for a "List of … episodes" page on Wikipedia, and uses it only where a season is literally labelled an *arc* or *saga*. A season is not an arc, and wrong arcs are worse than none.

### Adding or fixing arcs

1. Find the show's MyAnimeList id: the number in its MyAnimeList URL (`myanimelist.net/anime/20/Naruto` → `20`). For a show split across several MyAnimeList entries, use the first season's.
2. Create or edit `data/arcs/<id>.json`:

   ```json
   {
     "mal_id": 20,
     "title": "Naruto",
     "numbering": "absolute",
     "source": "https://naruto.fandom.com/wiki/Category:Arcs",
     "arcs": [
       { "name": "Land of Waves", "start": 1, "end": 19 },
       { "name": "Chūnin Exams", "start": 20, "end": 67 }
     ]
   }
   ```

   - Episode numbers count from 1 across the whole show, the same numbering AnimeFillerList uses.
   - Arcs must be in order and must not overlap. Gaps are fine.
   - Only the last arc may have `"end": null`, meaning it is still airing.
   - An arc interrupted by another can be listed twice under the same name, as Impel Down is in One Piece.
3. Run `npm test`. It checks every arc file, then open a pull request.

## Compared with "Anime filler and arcs"

REVENGE977, the author of Stremio Enhanced, published [Anime filler and arcs](https://github.com/REVENGE977/Stremio-anime-filler-and-arcs) in the plugin registry with a similar goal. This plugin is written from scratch; that one has no license, so none of its code is used here. Going by a reading of its v1.0.0 source, the main differences are:

| | This plugin | Anime filler and arcs v1.0.0 |
|---|---|---|
| Finding the show on AnimeFillerList | Ids via the Fribb mapping, then an exact-title match and a check of the fetched page; manual override setting | Fuzzy title matching |
| Episode numbering on long shows | Kitsu's exact mapping, so One Piece episode 1000 is labelled as episode 1000 | Season read from the text of the season picker |
| Story arcs | Editable data files in this repo; Wikipedia only where a heading says arc or saga | Arc table inside the plugin file; Wikipedia season labels otherwise |
| Arc display | Arc pill, arc header rows, and an arc picker that combines with the filters | Arc pill and an arc count |
| Settings schema | Uses `label`, which Stremio Enhanced's validator requires | Uses `title`, which the validator rejects |

## Development

```bash
npm test
```

The plugin is a single file with no build step. The top half (`AnimeFillerCheckerCore`) is plain functions with no DOM and no network: parsing, matching, numbering, merging and filters. That part is exported for Node, and the tests in `test/` run it against real responses saved in `test/fixtures/`. The bottom half runs only inside Stremio.

For quick testing outside Stremio Enhanced, the plugin also runs when pasted into the browser console on web.stremio.com. In a normal browser AnimeFillerList won't load, because it sends no CORS headers (Stremio Enhanced turns that check off).

`window.AnimeFillerChecker` exposes the current state, `refresh()` and `clearCache()` for debugging.

[CONTEXT.md](CONTEXT.md) defines the project's vocabulary, and [docs/adr/](docs/adr) records the decisions that are hard to undo.

## Credits

Episode data comes from [AnimeFillerList](https://www.animefillerlist.com) and [MyAnimeList](https://myanimelist.net) through the unofficial [Jikan API](https://jikan.moe). Id mapping is from [Fribb/anime-lists](https://github.com/Fribb/anime-lists). Episode numbering is from the [Kitsu addon](https://anime-kitsu.strem.fun) and Cinemeta. This project is not affiliated with any of them, or with Stremio.

## License

[MIT](LICENSE) © 2026 Nikola Borisov
