# Decisions

Why TreeNerd works the way it does. Each entry says what was decided, why, and what would change it.
The rules every change must meet are in [PRINCIPLES.md](../PRINCIPLES.md); the method in detail is in the
README's Methodology. Add an entry when you make a choice someone might later question.

## Data and accuracy

**Never "every tree".** NParks records managed trees, not the forest, so the site says how many trees
NParks records (the live count) and that forest trees aren't included. The link-preview image carries no count.

**No figure is written into the code or the page text.** Counts (trees, stations, roads with stories)
come from the build and are shown from `/api/meta` or the database. The method's limits (road distance,
trail distance, census year, minimum residents, carbon limit, MRT radius) are published by each build in
`meta.method`; the app reads them, and its fallback for older builds is checked against the pipeline by
`tests/test_method.py`. Rankings say how many places are listed, not a fixed "Top 25". Page descriptions
for link previews give no number. *Why:* NParks' data changes weekly, and text that was true on the day
it was written goes quietly wrong. The README's percentages are dated for the same reason.

**Unknown stays unknown.** A species' origin is marked non-native only when Kew records its whole
native range outside Asia; otherwise it's left blank. Height is shown in NParks' 3 m bands, not as a
single number. *Why:* a guessed value looks exactly like a measured one.

**Roads are derived.** NParks gives no street, so each tree goes to the nearest named road within
`roadMaxDistanceM` (30 m), preferring main roads. A park tree that close to a road counts for both.
*Why:* that's what a visitor walking the road sees. Counting it once would hide either the road's trees
or the park's.

**Carbon is only estimated where the model applies.** Chave et al. (2014) was fitted to trunks 5-212 cm
across and doesn't cover palms, so no estimate is made outside that range. *Why:* single figs measured
around their aerial roots were being credited with up to 490 tonnes.

**Trees per resident needs 1,000 residents.** *Why:* a ratio over a handful of people means nothing
(Tengah had 10 in 2020).

**Trails leave out nature reserve paths.** *Why:* forest trees aren't recorded one by one, so the counts
would look tiny and mislead.

**Park amenities: a chosen list.** Car parks, notice boards and map boards aren't shown. The build logs
the classes it leaves out, so a new kind NParks adds is noticed and can be added to `FACILITY_CLASSES`.

**A big jump in changes is treated as a data problem.** More than 5% of trees appearing or disappearing
in one update isn't logged as news. *Why:* that is almost always NParks re-issuing records.

**Sections of one park are one park.** NParks lists some parks in sections ("SBG LC Zone 1 (TNC)", "...
(Pond Gardens)"). When two or more entries share a name once the section label goes, they're one place;
a single "Jubilee Park (FCP)" keeps its name, and East Coast Park's Areas A-H, which are named on site,
stay separate. Old section addresses still open the park.

**Park paths say only what NParks' data supports.** Length open to walking, cycling allowed, boardwalks,
and "some paths have stairs" when there are any (never "no stairs": the data may be incomplete). No
wheelchair claims: NParks doesn't define its "wheeling" flag.

**Nature reserves: boundaries and NParks' own words.** The gazette's land lots are merged per reserve.
The page quotes NParks ("conserved under the Parks and Trees Act") and states no rules or fines, which
couldn't be confirmed from the Act. Their outline is solid where the conservation areas' is dashed, so
the two differ without relying on colour.

**On iPhone a card opens at 70% of the screen** (owner's choice): most of it shows, a strip of map stays
for the place, and the X returns to the map. The weather card folds to one line there; warnings never fold.

**Tree Conservation Areas: pages and outlines, no tree list.** The two areas hold about 129,000 recorded
trees. Listing or highlighting them would need an index on the trees table, rebuilt every update (about
0.6 million billed rows a month); the build works out their figures instead and the map draws the
boundary. The rule is quoted from NParks' current guidelines (girth over 1 m, measured 1 m above the
ground; older NParks material said 0.5 m). No count of "trees over 1 m" and no per-tree verdict: NParks'
records don't say at what height each girth was measured. No fine amount: it couldn't be confirmed from
the Act (the statute site refuses automated reads). The page says plainly that most private trees aren't
on the map, though the rule covers them, so a homeowner doesn't read "no dots" as "no rule".

**Area outlines are NParks' boundaries as published.** Coordinates are kept to about 10 cm, so only points closer together than that merge (Central: 2,604 of NParks' 2,621).
A simplified outline was within 3.6 m of NParks' line, but these are legal boundaries and the full
outlines are only about 80 KB, so there is no reason to redraw them. Which trees are inside is always
decided against NParks' original boundary.

**The "Conservation" tree type keeps NParks' name, with an explanation.** It's NParks' "conservation
trees" layer, mostly in nature parks and reserves, and different from the Tree Conservation Areas.
Renaming it (say, "Nature areas") would be our reading of the data, not NParks' definition.

## Live weather (NEA)

Readings come from NEA's real-time feeds (`src/weather.ts`). Each shows where it's from and when, and is
hidden once it's older than its feed's normal interval allows. Nothing is stored, and each feed is fetched
at most every two minutes, so there is no database cost.

| Shown | Why |
|---|---|
| Air temperature | People know it. Nearest station, under 30 min old. |
| Heat stress (WBGT) | The best single guide to whether a walk is comfortable. NEA's own rating, so we don't invent one. It already includes humidity, wind and sun. |
| 2-hour forecast | "Will it rain on my walk?" Nearest forecast area, named on the card. |
| Rain now | Measured, and from the densest network (rain gauges). Shown only while raining: no row is not a claim that it's dry. |
| Lightning | Safety in open parks. Shown for a strike within 10 km in the last 15 minutes. The 10 km is our choice, so the card shows the distance and never calls it "danger". NEA's feed includes strikes far outside Singapore. |
| UV index | Relevant to shade. NEA publishes one reading for Singapore, measured at Changi, and the card says so. Hidden at night (0). |
| PM2.5 (1-hour) | Air quality right now. Chosen by the owner over the 24-hour PSI, which lags. NEA's bands and advice are quoted from haze.gov.sg. The region is named, not called "here", because NEA doesn't publish region boundaries in this feed. |

| Not shown | Why |
|---|---|
| Humidity | Nearly always 60-95% in Singapore, so it doesn't help a decision; its effect is in heat stress. |
| Wind speed and direction | Measured in the open, not under trees, so it would misdescribe a shaded path. A "strong wind, keep away from trees" note would need a threshold NEA doesn't publish. |
| 24-hour PSI | Lags; replaced by 1-hour PM2.5 (owner's choice). |
| 24-hour and 4-day forecasts, radar | Not about the spot, and heavy on phones. |
| Flood alerts | About drains and roads, not trees. |

**Where the card appears.** Trees, parks, planning areas, subzones and roads up to 3 km across (from
the middle of the place's bounding box), and around any spot. Not on trails, park connectors (owner's
choice), constituencies or longer roads: one reading can't describe somewhere several km long. The card
says where distances are measured from.

**Distances under 1 km are shown to the nearest 100 m.** The point sent is rounded to 0.001° (about
100 m) so answers can be cached and a visitor's exact position never leaves the browser. Showing "640 m"
would claim more precision than that.

**One shared NEA cache, and backing off when refused.** data.gov.sg allows 12 real-time requests per
10 seconds with a development key (30 with a production key), and a weather card needs 7. When `/status`
fetched NEA directly, two open status tabs and a few visitors were enough to be refused. Now everything
reads through one 2-minute cache per data centre, and a refusal is remembered for 20 seconds so nothing
keeps asking. A production key would give more room.

**A feed that stops working is reported, not just hidden.** Hiding a reading keeps the page right, but
without an alert a broken feed could go unnoticed for weeks. The Worker checks every feed hourly and,
after an hour of trouble, opens a GitHub issue (at most one reminder a day), closing it on recovery.
Brief gaps don't alert. *Cost:* 7 requests an hour to NEA, and database writes only when the state
changes.

**Temperature colours follow Singapore's scale**, from NEA's 2024 readings (6.9 million, all stations):
under 26 °C is the coolest 5%, 26-29 a typical night or morning, 29-31 a typical day, 31-33 a hot
afternoon, 33 and up the hottest 2%. *Why:* a global scale would show almost every reading as hot.
Recheck against a newer year if the colours start to feel wrong.

**Age is NParks' estimate, with 29 shown as "29+" (11 Dec 2026).** The tree card shows NParks' AGE field as
"~N years (NParks' estimate)". NParks began plotting trees about 29 years before 2026, so every tree it already had
is listed as 29 (82,051 trees, none with a planting date; no tree without one is 28). For those trees, 29 means
"29 or more". The build publishes that age as `meta.age_cap`, the highest age among trees without a planting date,
so the app never has a year written into it. Builds without the field show plain "~29 years". A first version of
this review dropped the field as "not an age". The owner pointed out that 29 is when plotting began, and the
estimate is useful once it's caveated. Planting dates are labelled as NParks' record, because some may be the day
a tree was plotted. *Why 1822:* it's the year of Singapore's first botanic garden, so no planting record can be
older. NParks' 1400, 1500 and 1753 dates (on saplings) are errors, and so is a date in the future. Both are
dropped, along with the ages worked out from them (625 years).

**NParks' age 0 isn't shown (12 Dec 2026).** The owner's choice. On 12 Dec 2026, NParks gave age 0 to 36,175 trees:
1,934 with trunks at least 1 m round, and others with planting dates as early as April 2025, so NParks doesn't update
it as trees grow. We considered hiding 0 only above a girth cutoff, but ages 1, 3 and 5 also include thousands of
trunks over 1 m. Any cutoff would be a guess, so the card shows no age for every 0, and still shows a planting date
where NParks has one. The CSV keeps NParks' value.

**First-visit tip, and the iPhone card lowers when the map is moved (12 Dec 2026).** Both the owner's choice. The tip
is remembered in the browser's own storage (`treenerd-hint-seen`): a per-visitor convenience, so nothing is stored on
the server, and in a private window it may show again. It goes for good on closing it, opening a tree, or a press and
hold / right-click, and steps aside while a card is open. The card lowers only for a person's drag, pinch or rotate
(MapLibre's `originalEvent`), never for the app's own moves to a place, which would otherwise hide what was just opened.

**The Tree types panel keeps one row per type (12 Dec 2026).** The owner found its rows spaced out on iPhone. Each
row is 44 points tall, the smallest comfortable touch target, so the rows can't get shorter. A two-column layout
(two types per row, counts under names) would have made the panel about a fifth shorter; the owner chose to keep one
row per type, with names on one line and counts in one column.

**A place opened from a species' card is filtered to that species (12 Dec 2026).** The owner's report: "Roads with the
most" opened a general view of the road. It now opens filtered, as tapping a species under "Top species" already did,
and says so in a box at the top with the count and a "Show all trees here" button. The filter is in the link as `ps`,
so a shared link shows the same view. A species outside the place's top ten is counted from the place's own tree list
(`/ids?species=`): a read, not a write, so it doesn't add to the database bill.

**An open species' or place's trees stand out and take taps first (12 Dec 2026).** The owner's report: after a species
search, the filter wasn't clear and its trees were hard to tap. Its trees are now drawn at 1.5 times their size (at
least 2 px at zoom 11, 5 px at 14), on top, with a dark ring, and the rest fade to 6% opacity. A tap looks for the
open species' or place's trees first, and only falls back to any tree if none is in reach, so a faded neighbour
can't get in the way. This is drawing only: no data, Worker or cost change.

**Long lines break between their parts (12 Dec 2026).** The owner's choice: no long single lines on cards and lists.
Lines made of parts joined by " · " (a girth and a height, a common name and a family, a place and its distance) are
built by `dots()` in `public/app.js`, which keeps each part whole, so a line that doesn't fit breaks between parts
onto a second line. A list's figures take at most half the row, so the name beside them keeps room. Search results
now name species like everything else, scientific name over common name.

**A tree card's title is its scientific name (11 Dec 2026).** The owner's choice: NParks officers identify trees by
scientific name, and it's unambiguous where common names are shared or missing. The common name and family go under
it. Ranks ("var.", "subsp."), "sp.", the hybrid sign and cultivar names in quotes stay upright, as botanical
convention has it (`scientificParts` in `public/names.js`). Species pages, lists, "Species here" and the map's
hover label now lead with it too, the common name on a second line in grey (two lines, owner's choice 12 Dec 2026: on one line
the common name wrapped at random points) (owner's report, 11 Dec 2026: one card leading with
the scientific name and every list with the common name read as inconsistent). Search results do the same since 12 Dec 2026 (the owner asked that every card match),
though visitors usually type the common name: it's still on the result, under the scientific name.

**Placeholder names aren't shown as names (11 Dec 2026).** NParks writes "Tree", "Palm" or "Unknown" where no common
name was recorded ("Palm" is even given to an *Averrhoa*, which isn't a palm), "Wild Species" where the species wasn't
identified, and "Genus Species" for a genus alone. Showing them as names made a "Tree" species the most common common
name, and the trees-near-here card added different species together under it. The rule is in one file,
`public/names.js`, used by the app and the Worker's link previews, so they can't disagree. The nearby card now counts
by species, not by name. The CSV keeps NParks' text unchanged, because it's a copy of the records. Names that are
real but wrong in NParks' data (one *Vitex* is called "Wild Cinnamon") aren't corrected: the site can't tell which
half is wrong.

**Dates and times are Singapore's (11 Dec 2026).** Weather times and dates used the device's time zone, so a
reading taken at 9:08 am showed as "1:08 am" outside Singapore. They're always shown in Singapore time, where the
trees and stations are.

## Design (iPhone and iPad first)

**Colour-blind-safe colours.** Every set of colours that means something stays distinguishable with
protanopia, deuteranopia and tritanopia (CIEDE2000 ΔE at least 15, checked by `tests/test_colours.py`).
Colour is never the only cue: legends name the types, points of interest are rings rather than dots,
and the trail is a neutral line. Temperature colours change in lightness as well as hue, so their order
survives colour blindness.

**Small screens first.** Touch targets are at least 44 points. Panels come up from the bottom on phones,
and nothing depends on hover. The weather card puts each reading's source on its own smaller line, so the
value reads first.

**The tree-types panel never hides a filter.** It's called "Tree types", not "Show" (which read as
a button) or Show/Hide (which would sit above the checkboxes and read as "hide these trees"). Closed, it
still shows a dot per type and the number of trees on the map, so the colours can be read and a filter
can't be forgotten: switched-off types are hollow rings and the count reads "4 of 6 types". "Show all"
appears only while something is off. Counts are the build's per-type counts.

**Camera padding is dropped once a move ends (11 Dec 2026).** Moves that keep a spot clear of the card
pass `padding`, and MapLibre (4.7.1) keeps it on the camera. `maxBounds` then holds only the padded part
of the view inside the basemap, so after opening a card on iPhone you could zoom out and see blank space
under the card. A `moveend` handler swaps the padding for the same view without it, centred on the middle
of the screen. Nothing moves on screen, and the whole screen is held inside the basemap again. *Why not
stop passing padding:* `fitBounds` needs it to fit a place above the card, and resetting it afterwards
covers every move, including future ones.

**A compact title bar on iPhone cards (11 Dec 2026).** The grab bar used to be a 44-point strip of its own above
the title, which made the title bar tall, and a one-line title bar was shorter than the X, so the divider shown
once the card scrolls cut through the X's circle. The grab area is still 44 points tall (to tap and drag), but
only its top 20 points are opaque: the rest lies clear over the top of the title. The X is level with the title's
first line and the title bar is at least 40 points tall, so it always holds the 36-point circle.

**Tree types list: larger text, not shorter rows (11 Dec 2026).** On touch screens every row must stay 44
points tall to tap (PRINCIPLES.md), so the list is made to read less spaced out by using iOS list-size text
(15 px) and less padding around its dividers, rather than by making the rows shorter.

**Features hide until their data exists.** Trails and the per-resident rankings appear only once the
live build has them. *Why:* code and data deploy separately, and an empty feature looks broken.

## Reliability and cost

**Blue/green data.** Each update loads into the database that isn't live, is audited, then switched to.
The previous build is kept for a one-step rollback.

**Weekly updates only.** An update rewrites the whole database: about 6.5 million billed rows, against
50 million included a month. No extra updates, rebuild triggers or full indexes on `trees` without
stating the cost.

**Edge caching before computing.** Anything that's the same for every visitor is cached at the edge;
API answers are keyed to the build. Live weather is cached for a minute and never kept stale in browsers.

**Tests run on their own Worker environment**, with a rate limit a fast test run can't hit, and on
WebKit (macOS) as well as Chromium, because most visitors use Safari on iOS.

**A missed weekly update is requested again, even if NParks hasn't edited.** The Worker's 6-hourly
check asks GitHub to run the update once the data is over 8 days old, at most once every 20 hours.
It used to require an NParks edit too, so a skipped run in a quiet week left the site marked "update
overdue" with nothing to fix it, while other sources (data.gov.sg, roads) may have changed. The cost is
the update that was missed, not an extra one; a run that keeps failing still opens an issue each time.

**A layer that vanishes stops the update.** Optional sources (amenities, trails, heritage sites,
stations, census) are skipped when their download fails, so the audit compares each kind of place, each
amenity class (10 or more) and the trees on trails with the previous update: a drop of over 20% stops
it, and the site keeps the previous data. A real drop that large is rare enough to want a person to look.

**Kew's checklist has a fallback.** The data workflow keeps the last copy (GitHub cache); if Kew can't be
reached, that copy is used rather than stopping the update. It changes a few times a year.

**A data.gov.sg file that shrinks a lot is replaced by the last complete copy.** On 22 Dec 2026 NParks
republished its parks outlines with 105 areas instead of about 440 (most of East Coast Park, Bishan-Ang
Mo Kio Park and others missing), and the audit stopped two updates in a row. The data workflow now keeps
the last complete copy of each data.gov.sg source (GitHub cache, saved only when a whole run succeeds).
A fresh download with under 80% of that copy's records is set aside and the copy is used; the run says so
in its summary and opens an issue, so a person checks whether the source has really changed. A copy more
than 42 days old isn't used: the update stops instead. *Why:* a broken upload shouldn't hold back the
weekly tree update, and the previous NParks file is still NParks' data, a week or two older. Cost: a few
hundred MB of GitHub cache; no extra updates or database writes. With nothing kept yet (the first run
after this change), a shrunken file still stops the update through the audit, as before.

**/status shows whether GitHub still runs the weekly update.** GitHub switches off scheduled workflows
after 60 days without activity in a public repository, which would stop updates silently.

**Subzones are from the 2019 Master Plan, planning areas from 2025.** No 2025 subzones are published
yet, and the 2020 census counts residents by 2019 subzone. 185 trees (0.02%, 22 Nov 2026) sit in a 2019
subzone that straddles a 2025 planning-area boundary.

**A bad NEA reply is never cached as healthy.** A reply is checked to be valid data before it's cached
for 2 minutes; one that isn't is treated like an error (cached for 20 seconds, so callers back off
instead of all asking again at once).

**One page shows whether every dependency works.** `/status` checks the other services live on load (reused
for 30 seconds, rate-limited like the API), but reads NEA through the weather card's shared cache and reads when the scheduled jobs last ran. It shows whether each
secret is set and accepted, never its value. The jobs record their last run in the live database's meta
table (about 840 rows a month); that history starts again after each weekly update, which replaces the
database. It isn't linked or indexed; Cloudflare Access is what actually keeps it private.

**The dev site is behind Cloudflare Access** and shows a banner, so unfinished work isn't mistaken for
the live site.
