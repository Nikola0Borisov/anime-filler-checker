# A regular Stremio addon, showing an Info Row in the stream list

Version 2 replaces the Stremio Enhanced plugin with a regular Stremio addon: a small HTTP server (`src/server.js`) that answers the `stream` resource for `tt` and `kitsu` episode ids. For an anime episode it returns one informational stream, the **Info Row**, carrying the episode's Classification, Story Arc and Next Canon. The plugin file is gone.

**Why.** The plugin only ran inside Stremio Enhanced, a desktop-only Electron client, and it worked by editing Stremio's DOM. The goal is to use the checker on a TV, a phone and a computer, which means the official Stremio apps, and those only load addons over the addon protocol. As a bonus, AnimeFillerList's missing CORS headers no longer matter (the server fetches it, not a browser), and one server's cache serves every device.

**Options considered for where the information goes.**
- *Info Row in the stream list* (chosen). Stream responses from all installed addons are combined, so the row appears on the normal Cinemeta and Kitsu show pages whatever the addon order.
- *Labelled episode titles on a meta resource for `tt` ids.* Rejected: Stremio takes a show's page from the first addon in install order that can answer, Cinemeta is always first, and the official apps cannot reorder addons.
- *The addon's own catalog with labelled copies of each show* (including Canon Only / Hide Filler versions). Not built for now: watch progress would be tracked separately from the normal show, and it duplicates the library. It could be added later as a second resource without changing the Info Row.

**Consequences.**
- No badges, Summary Bar or Filter chips in the episode list; the addon protocol cannot add them. The information is one tap deeper, per episode.
- The addon has to be hosted at a public HTTPS address for TVs and phones. The repository ships a dependency-free Node server and a Dockerfile; hosting is the user's choice.
- Stream requests have a deadline, so the first request for a show answers with AnimeFillerList and arc data and says MyAnimeList is still loading; that answer is sent `no-store` so clients ask again.
- Settings (story arcs on/off, slug overrides) live in the install URL as base64url JSON. Changing that encoding breaks existing install URLs, so a new shape needs to accept the old one.
- The `info` stream's `externalUrl` opens AnimeFillerList. It has no `bingeGroup`, so Stremio's auto-play never picks it.
