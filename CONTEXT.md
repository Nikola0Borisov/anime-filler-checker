# Anime Filler Checker

A Stremio addon that tells a viewer which episodes of an anime are worth watching, in the first row of each episode's stream list.

## Language

**Classification**:
The single label an episode carries: one of **Canon**, **Mixed**, **Filler**, **Recap**, or **Unknown**.
_Avoid_: type, category, status

**Canon**:
An episode that adapts the source material, or anime-original story the show treats as canonical (AnimeFillerList's "Manga Canon" and "Anime Canon" both map here).
_Avoid_: manga canon, anime canon (as separate classifications)

**Mixed**:
An episode that is part canon, part filler (AnimeFillerList's "Mixed Canon/Filler"). Only AnimeFillerList can produce it.

**Filler**:
An episode with no basis in the source material.

**Recap**:
An episode that mostly replays earlier events. Only MyAnimeList (via Jikan) can produce it; it overrides whatever AnimeFillerList says.

**Unknown**:
An episode neither source has data for. Its **Info Row** says "Not listed".

**Primary Source**:
AnimeFillerList. Wins on Canon / Mixed / Filler.
_Avoid_: AFL (in prose)

**Secondary Source**:
MyAnimeList, read through the Jikan API. Always consulted; supplies **Recap**, and fills in episodes the **Primary Source** lacks.
_Avoid_: fallback (it is merged, not only a fallback)

**Story Arc**:
A named, contiguous range of episodes telling one storyline (e.g. "Chunin Exams", episodes 20–67 of Naruto). Ranges use **Absolute Episode** numbers. Independent of **Classification**: a Filler episode can sit inside a Story Arc.
_Avoid_: season, saga (unless the show itself calls it that)

**Absolute Episode**:
An episode's number counted from 1 across the whole show, ignoring Stremio's season split. Specials (season 0) have none.

**Info Row**:
The one informational entry the addon puts at the top of an episode's stream list: its **Classification**, **Story Arc** and **Next Canon**. It is not a playable stream; selecting it opens the show's AnimeFillerList page.
_Avoid_: badge, stream (unqualified)

**Next Canon**:
The first **Canon** or **Mixed** episode after a **Filler** or **Recap** one, by **Absolute Episode**. Only shown for **Filler** and **Recap**.

**Anime Match**:
The link between a Stremio show and its entries in the two sources. A show with no **Anime Match** gets no **Info Row** at all; a matched show whose sources both fail gets an **Info Row** with only the error.

## Relationships

- A show's episodes each have exactly one **Classification**
- **Recap** from the **Secondary Source** beats anything from the **Primary Source**
- **Mixed** only ever comes from the **Primary Source**
- **Story Arcs** come from the project's own curated arc data; Wikipedia is consulted only when a heading literally names an arc or saga

## Example dialogue

> **Dev:** "Episode 220 is filler on AnimeFillerList but MAL flags it recap. What's its **Classification**?"
> **Domain expert:** "**Recap**. Recap always wins."

## Flagged ambiguities

- "Fallback" for MAL was used loosely; resolved: the **Secondary Source** is always merged, not only used when the **Primary Source** is missing.
