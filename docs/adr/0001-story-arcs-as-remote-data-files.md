# Story arcs live as data files in this repository, fetched at runtime

Story arc ranges are kept in `data/arcs/<mal_id>.json`, one per show, and the addon server downloads them from `raw.githubusercontent.com/Nikola0Borisov/anime-filler-checker/main/data/arcs/`. They are not bundled into the server.

**Why.** Arc data is hand-curated and will be corrected and extended far more often than the code changes. Fetching it means a fix reaches every running server within a cache period (1–7 days), with no release and no redeploy, and contributors only need to edit JSON. The alternative we rejected was an arc table inside the code (what the "Anime filler and arcs" plugin does): every arc fix becomes a release. Guessing arcs from Wikipedia season labels was also rejected as the main source, because seasons are usually not arcs.

**Consequences.**
- The URL, the file naming (the show's anchor MyAnimeList id, i.e. its first entry) and the JSON shape are a public contract. Running servers (and the 1.x Stremio Enhanced plugin still installed in places) keep fetching them, so moving the repository, renaming the branch or changing the shape breaks arcs for existing users. A new shape needs a new path (e.g. `data/arcs/v2/`) while the old one is kept.
- Arc numbering is absolute (from 1 across the whole show), like AnimeFillerList, so it does not depend on how Stremio splits seasons.
- A missing file (404) means "no curated arcs" and falls back to Wikipedia; any other failure is shown as an error in the Info Row and retried after a few minutes.
