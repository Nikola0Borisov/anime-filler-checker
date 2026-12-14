# Anime Filler Checker

A Stremio Enhanced plugin that tells a viewer which episodes of an anime are worth watching, and lets them filter the episode list by that.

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
An episode neither source has data for. Shows no **Badge**, and is treated as **Canon** by every **Filter**.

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

**Badge**:
The colored label showing an episode's **Classification** in the episode list.

**Summary Bar**:
The row above the episode list: per-**Classification** counts on the left, **Filter** chips on the right.

**Filter**:
Which episodes the list shows. Remembered per show. Excluded episodes are hidden, not dimmed.
- **All**: every episode
- **Hide Filler**: everything except **Filler** and **Recap**
- **Canon Only**: **Canon** and **Unknown**
- **Filler Only**: **Filler** and **Recap** (exactly what **Hide Filler** removes)

**Anime Match**:
The link between a Stremio show and its entries in the two sources. A show with no **Anime Match** gets no **Summary Bar** at all; a matched show whose sources both fail gets a **Summary Bar** with only the error and **Refresh**.

**Refresh**:
Discards a show's cached **Classifications** and fetches them again from both sources.

## Relationships

- A show's episodes each have exactly one **Classification**
- **Recap** from the **Secondary Source** beats anything from the **Primary Source**
- **Mixed** only ever comes from the **Primary Source**
- A **Story Arc** filter and a **Filter** combine: an episode shows only if both admit it
- **Story Arcs** come from the project's own curated arc data; Wikipedia is consulted only when a heading literally names an arc or saga

## Example dialogue

> **Dev:** "Episode 220 is filler on AnimeFillerList but MAL flags it recap. What's its **Classification**?"
> **Domain expert:** "**Recap**. Recap always wins."

## Flagged ambiguities

- "Fallback" for MAL was used loosely; resolved: the **Secondary Source** is always merged, not only used when the **Primary Source** is missing.
