# Anime Filler Checker

A [Stremio](https://www.stremio.com) addon that tells you whether an anime episode is worth watching. It works in every Stremio app: TV, phone, desktop and web.

Open any anime episode and the first row of its stream list says:

```
🔴 FILLER    Filler · episode 26
             📖 Chūnin Exams (ep 20–67)
             ⏭ Next canon: S1E27 (ep 27)
```

- **Classification**: 🟢 **Canon**, 🟡 **Mixed**, 🔴 **Filler** or 🔵 **Recap**, from [AnimeFillerList](https://www.animefillerlist.com) with [MyAnimeList](https://myanimelist.net) (via [Jikan](https://jikan.moe)) merged in.
- **Story arc** the episode belongs to, with its episode range.
- **Next canon episode** when the one you opened is Filler or Recap, so you know what to skip to.

Selecting the row opens the show's AnimeFillerList page. Shows that aren't anime get no row.

## What changed from the Stremio Enhanced plugin

Versions 1.x were a [Stremio Enhanced](https://github.com/REVENGE977/stremio-enhanced) plugin that drew badges, a summary bar and filter chips into Stremio's episode list. That only worked in Stremio Enhanced on a computer. Version 2 is a regular addon, so it works wherever Stremio runs, but regular addons can't change Stremio's own screens. So there are no badges in the episode list and no filter chips. The information appears in each episode's stream list instead. See [ADR 0002](docs/adr/0002-regular-stremio-addon.md).

## Install

A Stremio addon is a small web server. Your TV and phone can only install it from a public **HTTPS** address, so it has to run somewhere they can reach. Once it is running:

1. Open `https://<your-address>/configure` in a browser.
2. Pick your settings and press **Install in Stremio**, or copy the URL and paste it into Stremio's addon search box.
3. Addons sync through your Stremio account, so after you install it on one device it appears on your TV and phone too.

Stremio desktop on the same computer can use `http://127.0.0.1:7000/manifest.json` without HTTPS, which is handy for trying it out.

### Running it

Needs Node.js 20 or newer. There are no dependencies to install.

```bash
npm start
```

Or with Docker:

```bash
docker compose up -d
```

To reach it from your TV and phone you need HTTPS in front of it. A few ways:

- **Your own computer or home server, plus [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)**: gives a free `https://` address with no open ports. Point the tunnel at `http://localhost:7000`.
- **A free container host** such as Render, Koyeb or Fly.io: deploy this repository with its `Dockerfile`. Free tiers that sleep when idle make the first request after a pause slow, and some don't keep the disk cache, so the first request for each show after a restart is slower.
- **Any VPS** with a reverse proxy (Caddy, nginx) doing HTTPS.

### Configuration

| Variable | Default | |
|---|---|---|
| `PORT` | `7000` | Port to listen on |
| `HOST` | `0.0.0.0` | Address to listen on |
| `CACHE_DIR` | `.cache/` (`/data` in Docker) | Where fetched data is cached between restarts |
| `STREAM_DEADLINE_MS` | `8000` | Longest a stream request waits for data before answering with what it has |
| `ARCS_BASE_URL` | this repository's `data/arcs/` on GitHub | Where story arc files are downloaded from |

## Settings

On the `/configure` page (Stremio's **Configure** button on the addon opens it too):

- **Show story arcs**: the arc line in the info row.
- **AnimeFillerList slug overrides**: fixes a wrong or missing match, e.g. `tt0388629=one-piece, kitsu:11=naruto`. The slug is the last part of the show's AnimeFillerList URL.

Settings are stored in the install URL itself. To change them, configure again and reinstall.

## What the labels mean

| Label | Meaning | Comes from |
|---|---|---|
| 🟢 **Canon** | Adapts the source material, including anime-original story the show treats as canon | AnimeFillerList "Manga Canon" and "Anime Canon"; MyAnimeList when AnimeFillerList has no data |
| 🟡 **Mixed** | Part canon, part filler | AnimeFillerList "Mixed Canon/Filler" only |
| 🔴 **Filler** | Not based on the source material | AnimeFillerList; MyAnimeList's filler flag when AnimeFillerList has no data |
| 🔵 **Recap** | Mostly replays earlier episodes | MyAnimeList's recap flag only. It overrides AnimeFillerList, which lists recaps as filler |
| ⚪ **Not listed** | Neither source knows this episode yet | |

Specials (Stremio's season 0) get no row.

## How it works

1. **Which anime is this?** Stremio identifies a show by IMDb id (`tt0409591`) or Kitsu id (`kitsu:11`). The [Fribb anime-lists](https://github.com/Fribb/anime-lists) mapping turns that into MyAnimeList ids, including which TV season each MyAnimeList entry covers. A show that isn't in the mapping is left alone.
2. **Which episode is this?** AnimeFillerList and story arcs count episodes from 1 across the whole show. Stremio's metadata (Cinemeta) splits long shows into TVDB seasons, and TVDB doesn't always list every episode. One Piece's crossover episode 590 is missing there, so adding up the earlier seasons puts every One Piece episode after 590 one off (season 21 episode 1 would be labelled as 891 instead of 892). The addon uses the [Kitsu addon's](https://anime-kitsu.strem.fun) exact season/episode-to-episode mapping where it exists, and adds up season lengths only where it doesn't.
3. **AnimeFillerList** has no ids, only URLs. The addon matches the show by exact title, using Stremio's name and MyAnimeList's titles plus the year to tell remakes apart. If no title matches exactly, it uses MyAnimeList only rather than guess. AnimeFillerList's own show index links some shows to the wrong page, so the addon also checks the title on the page it fetched before trusting it.
4. **MyAnimeList** (through Jikan) supplies Recap, and fills in episodes AnimeFillerList doesn't cover. Jikan is slow or down fairly often. The first time anyone opens a show, the addon answers as soon as AnimeFillerList and the arcs are in (a second or two), notes that MyAnimeList is still loading, and keeps loading it in the background. The next episode you open has it.
5. **Caching**: the server caches everything on disk. Show data is kept for 7 days for finished shows and 1 day for airing ones; the id mapping and AnimeFillerList's show index for 30 days. A source that failed is retried after 5 minutes.

One server serves everyone who installs from it, so each show is fetched once for all of them.

## Story arcs

Arcs come from the JSON files in [`data/arcs/`](data/arcs), one per show, named after the show's first MyAnimeList id. The addon downloads them from this repository, so arcs can be fixed or added without redeploying the server.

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

For other shows the addon looks for a "List of … episodes" page on Wikipedia, and uses it only where a season is literally labelled an *arc* or *saga*. A season is not an arc, and wrong arcs are worse than none.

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
3. Run `npm test`. It checks every arc file. Then open a pull request.

## Development

```bash
npm test
npm start
```

| File | |
|---|---|
| [`src/core.js`](src/core.js) | Pure functions: parsing, matching, numbering, merging, the info row. No network. Tested against real responses saved in `test/fixtures/`. |
| [`src/sources.js`](src/sources.js) | Every outside source, each answer cached |
| [`src/show.js`](src/show.js) | Builds one show's data and keeps recent shows in memory |
| [`src/addon.js`](src/addon.js) | The Stremio addon protocol over `node:http` |
| [`src/configure.js`](src/configure.js) | The install / settings page |
| [`src/cache.js`](src/cache.js) | Memory + disk cache |

Try a single episode with `curl http://localhost:7000/stream/series/tt0409591:1:26.json`.

[CONTEXT.md](CONTEXT.md) defines the project's vocabulary, and [docs/adr/](docs/adr) records the decisions that are hard to undo.

## Credits

Episode data comes from [AnimeFillerList](https://www.animefillerlist.com) and [MyAnimeList](https://myanimelist.net) through the unofficial [Jikan API](https://jikan.moe). Id mapping is from [Fribb/anime-lists](https://github.com/Fribb/anime-lists). Episode numbering is from the [Kitsu addon](https://anime-kitsu.strem.fun) and Cinemeta. This project is not affiliated with any of them, or with Stremio.

## License

[MIT](LICENSE) © 2026 Nikola Borisov
