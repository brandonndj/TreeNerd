# 🌳 TreeNerd

**[treenerd.fyi](https://treenerd.fyi)**: explore the trees NParks records in Singapore.

TreeNerd maps the trees NParks records in Singapore (889,678 at the 22 November 2026 update; forest trees, such as those in the nature reserves, aren't recorded one by one) and makes them searchable by **road**, **park**, **planning area**, **subzone**, **park connector**, **constituency**, **MRT station**, **address** or **species**. Pick a place to see how many trees it has, which species dominate, how much carbon they store, and its largest trees. Pick any tree to see its details.

![TreeNerd showing the trees of Orchard Road](docs/screenshot.jpg)

## Principles

Why things are done the way they are, from the weather readings chosen to the map colours, is recorded in [docs/DECISIONS.md](docs/DECISIONS.md).

Every build must meet three requirements, in this order: **accuracy**, a good **iPhone and iPad experience**, and **reliability**. They're defined, with the checks that enforce them, in [PRINCIPLES.md](PRINCIPLES.md).

## Features

- **Forgiving search**: typos and abbreviations work ("orchad rd", "upp thomson", "jln kayu"), and species match by common, scientific, Chinese and Malay names.
- **Address and station search**: postal codes, HDB blocks, building names and MRT/LRT stations show the trees within 100–500 m.
- **Place summaries**: tree and species counts, share of native species, estimated carbon, heritage trees, and top species (tap one to filter the map). Each summary lists its largest trees and offers a CSV download.
- **Tree cards**: species, girth, height, NParks' estimated age and planting date, estimated carbon, and the road, park, area and constituency the tree is in. Heritage trees include their story.
- **Trees near me**, using your location, or anywhere: press and hold the map on a phone or tablet, or right-click on a computer.
- **Trails**: NParks' park connector routes (Round Island Route, Coast-to-Coast Trail, Rail Corridor and others) and each town's cycling paths, with the route drawn on the map and trees per km.
- **Amenities and heritage**: park toilets, fountains, playgrounds, shelters and more, hawker centres, and historic sites and national monuments, on park pages and around any spot.
- **Trees per resident** for each area and subzone (2020 census), and **road descriptions** from the National Library Board.
- **Tree Conservation Areas**: NParks' two gazetted areas (Central and Changi), each with a page, its boundary on the map (or both, with a switch in the Tree types panel), and NParks' rule: cutting a tree with a girth over 1 m, measured 1 m above the ground, needs NParks' approval, private land included.
- **Weather now** from NEA: air temperature and heat stress at the nearest station, the 2-hour forecast, rain and lightning nearby, the UV index and PM2.5.
- **Rankings**: the roads, parks, trails and areas with the most trees, species, stored carbon, trees per km or trees per resident, and the widest trunks. Tap the empty search box to find them.
- **Recent changes**: trees added to, or no longer in, NParks' records, for each place and for the whole island.
- **Made for phones**: a resizable bottom sheet and large tap targets. It can be installed to the home screen.
- **Light and dark themes**: follows your device by default and can be switched from the map.
- **Shareable links** for every view, with rich previews in messaging apps. The browser's Back button steps through what you opened.

## Links

Every view has its own URL:

| URL | Opens |
|---|---|
| `/?p=road/orchard-road` | A place. Kinds: `road`, `park`, `trail`, `subzone`, `planning_area`, `pcn`, `constituency`, `heritage_road` |
| `/?s=3106` | A species |
| `/?t=12561254` | A single tree |
| `/?near=1.3039,103.8359,150` | Trees within 150 m of a point (radius 100, 150, 250 or 500) |
| `/?q=238859` | The app with a search already filled in |
| `/?top=road:trees` | A ranking: a kind of place, then `trees`, `species`, `carbon`, `per_km` (trails) or `per_resident` (areas, subzones). `/?top=tree` lists the widest trunks |
| `/?top=changes` | Trees recently added or removed |

Add `&c=1,2` to show only some tree types (1 street, 2 park, 3 Botanic Gardens, 4 planted by public, 5 conservation, 6 heritage), and `#map=zoom/lat/lng` to set the map view.

## How it works

```
Data pipeline (GitHub Actions: weekly)
  fetch  → public tree inventory, open government geodata, OpenStreetMap roads, reference tables
  build  → clean, de-duplicate, spatial joins, carbon estimates, comparison with the previous build
  audit  → re-count every figure, compare a sample of trees with the live source; stop on any failure
  output → vector tiles, database, search index, CSV export

Cloudflare Worker
  /              app shell, with per-link titles and previews
  /api/*         JSON API: search, places, trees, species, nearby, address search
  /tiles/*       vector tiles, one small request per tile (read from a PMTiles archive in R2)
  /data/*        data files (CSV export, archive)
  /sitemap.xml   every place and species page
```

- **Front end**: plain JavaScript with [MapLibre GL](https://maplibre.org), with no build step.
- **Tiles**: one [PMTiles](https://protomaps.com/docs/pmtiles) archive in storage. The Worker reads it and serves ordinary tile requests, so the map also works on networks that block partial-file requests.
- **Worker**: TypeScript on Cloudflare Workers, with D1 (database), R2 (files) and edge caching keyed to each data build.
- **Zero-downtime updates**: two databases take turns. Each update loads the idle one, checks it, then switches the site over, together with the tiles and search files that belong to it. The previous build stays as a rollback, which the `Roll back data` workflow restores.
- **Monitoring**: `/api/health` reports whether everything is present and the data is fresh. `/status` (and `/status.json`) is the owner's page of every dependency: the data build, each NEA feed (through the same 2-minute cache the weather card uses, so it adds no load on data.gov.sg), NParks' tree layer, OneMap search and basemap, whether each key or token is set and accepted (never its value), and when the scheduled checks last ran. It isn't linked or indexed; put it behind Cloudflare Access to keep it private. A failed update opens an issue, and a missed weekly update triggers a rebuild.
- **Pipeline**: Python with Shapely; tiles are built with Tippecanoe.

| Path | Contents |
|---|---|
| `public/` | Front end: `index.html`, `app.js`, `app.css`, icons, `_headers`, vendored libraries |
| `src/worker.ts` | Worker entry: routing, API, caching, rate limiting, scheduled freshness check |
| `src/tiles.ts` | Vector tiles from the PMTiles archive |
| `src/search.ts` | Fuzzy search over places and species |
| `src/geocode.ts` | Address-search helpers (query clean-up, result parsing) |
| `src/pages.ts` | Page titles, link previews, sitemap |
| `pipeline/` | `fetch.py` (sources), `build.py` (cleaning, joins, outputs), `enrich.py` (species gaps from Kew, with accuracy check), `wood.py` (wood density), `changes.py` (trees added and removed), `extras.py` (trails, amenities, heritage sites, residents, road descriptions), `audit.py` (accuracy audit run before publishing) |
| `data/sources.json` | Upstream sources used by the pipeline |
| `schema.sql` | Database schema |
| `tools/announce.py` | Posts new changelog entries to the Telegram channel |
| `tests/` | Unit tests for the pipeline, search, address search and security headers |
| `tests/e2e/` | Integration tests: the Worker's API and the app in a browser, on a small fixture site (`tests/fixtures/site`) |

## API

The app's own API is public and read-only: `GET` only, JSON, rate-limited per visitor, cached per data build. It's there for the app, so it can change without notice. For bulk use, download the full CSV instead of crawling.

| Endpoint | Returns |
|---|---|
| `/api/meta` | The current build: date, counts, sources |
| `/api/search?q=&kind=&limit=` | Places, stations and species matching `q` |
| `/api/geocode?q=` | Addresses, postal codes and buildings (via OneMap) |
| `/api/place/{kind}/{slug}` | Summary of a place, with its recent changes |
| `/api/place/{kind}/{slug}/trees?sort=&limit=&offset=&species=` | Its trees. `sort`: `girth`, `height`, `age` or `species`. Not for Tree Conservation Areas (`kind=tca`, 404): their figures are worked out by the build and their trees aren't listed |
| `/api/place/{kind}/{slug}/trees.csv` | The same as a CSV download |
| `/api/tree/{id}` | One tree, with its species and places |
| `/api/species/{id}` | One species, with where it's most common |
| `/api/near?lat=&lng=&r=` | Trees within `r` metres (10–600) of a point in Singapore |
| `/api/top?kind=&by=` | Rankings |
| `/api/weather?lat=&lng=` | Live NEA readings near a point: `reading` (air temperature), `heat`, `forecast`, `rain`, `lightning`, `uv`, `air`; each null when there's no fresh one |
| `/data/trails.geojson` | The trail routes, for drawing on a map |
| `/api/changes` | Trees recently added or removed |
| `/api/health` | 200 when everything is present and the data is fresh, otherwise 503 |
| `/data/trees.csv.gz` | All the recorded trees, as one CSV |

## Methodology

Percentages below are from the 22 November 2026 update and move a little each week. The site never shows them from this file: every figure visitors see is computed by the build, checked by `pipeline/audit.py`, and published with it (`/api/meta` has the current totals; the method's limits are in `meta.method`, which the About panel reads).

- **Roads are derived, not supplied.** The source data has no street field. Each tree is assigned to the nearest named road within 30 m, with main roads preferred over walkways and driveways. About 83% of trees are matched to a road; just over half of the rest are in parks. A park tree within 30 m of a named road counts for both the road and the park (about 29% of park trees).
- **Areas** (subzones, planning areas, parks, constituencies, Tree Conservation Areas) are assigned by point-in-polygon.
- **Parks** NParks lists in sections ("Singapore Botanic Gardens LC Zone 1 (TNC)", "Bishan-Ang Mo Kio Park (Pond Gardens)") are one park: entries that share a name once the section label is removed are combined; a lone label such as "(FCP)" stays. Old section addresses still open the combined park.
- **Nature reserves** come from NParks' Nature Reserves Gazette (data.gov.sg): its land lots are merged into one outline per reserve (`/data/reserves.geojson`) and drawn with the "Nature reserves" switch, or on the park page of a reserve, matched by name. The page quotes NParks on what reserves are; it states no rules beyond that, because the Act's text couldn't be read to confirm them.
- **Park paths** come from NParks Tracks (data.gov.sg): each path segment is placed in the park its midpoint falls in, and lengths are measured in SVY21 metres. A park page shows the length open to walking, how much of it allows cycling, boardwalk length and whether any stairs, for parks with at least 100 m of paths. NParks' "wheeling" flag isn't used, because NParks doesn't say what it covers. The audit checks each park's figures add up and match the build's summary.
- **Tree Conservation Areas** come from NParks' dataset on data.gov.sg. Each has a page whose figures (trees, species, tree types, top species, carbon) the build works out and `pipeline/audit.py` re-counts, so the page needs no extra index on the trees table; its trees aren't listed or highlighted, and the outline (`/data/tca.geojson`, NParks' boundary as published, coordinates to about 10 cm, so only points closer together than that merge) is drawn instead. The page's map extent is the boundary's, not the recorded trees', since many trees inside are on private land and aren't recorded. The rule shown is NParks' current wording (Guidelines on Greenery Provision and Tree Conservation for Developments, version 5.1, 2026): girth over 1 m, measured 1 m above the ground. The site doesn't say whether a given tree needs approval, because NParks' records don't say at what height each girth was measured, and it states no fine, which couldn't be confirmed from the Act itself. NParks' dataset links to a page that no longer exists, so the site links to NParks' current page.
- **The "Conservation" tree type** is NParks' layer `OPS.M1_CONSERVATIONTREES`. NParks doesn't describe it; at the 22 November 2026 update, 93% of its 4,441 trees were in nature parks and reserves and 167 were inside a Tree Conservation Area. It isn't the same thing as the areas, and the About panel says so.
- **Carbon is an estimate.** It uses a standard pantropical allometric model (Chave et al., 2014) on girth, height band and wood density, with 47% of biomass counted as carbon. Treat it as indicative.
  - **Wood density** comes from the [Global Wood Density Database v.2](https://doi.org/10.5281/zenodo.16919509). A tree uses the value for its species (about 80% of trees; names are matched as NParks records them, then by Kew's accepted name), otherwise the average for its genus (15%), otherwise the average across the matched trees (5%).
  - **No estimate is made where the model doesn't apply**: palms, pandans and bamboo (about 29,000 trees), and trunks recorded as wider than 2.12 m across (about 370 trees, mostly figs measured around their aerial roots). The model was fitted to trunks 5–212 cm in diameter; before this limit, single figs were credited with up to 490 tonnes. Place totals leave these trees out.
  - The model was built for forest trees, so it's still rough for heavily pruned street trees.
- **Every update is audited before it's published.** Every place and species figure is re-counted from the tree table, and 300 random trees are compared with NParks' live records. If anything disagrees, the update stops and the site keeps its previous data.
- **Heights are banded** (3 m bands) as published by the source.
- **Age** is NParks' estimate, shown as one. NParks began plotting trees about 29 years before 2026, so every tree it already had is listed at the same age: 82,051 trees on 11 December 2026, each without a planting date. The build publishes that age as `meta.age_cap` (the highest age of trees without a planting date, checked by `pipeline/audit.py`), and the card shows it as "29+". A **planting date** is as NParks records it and may be the day the tree was plotted rather than planted, so the card labels it as NParks' record. Dates before 1822, the year of Singapore's first botanic garden, or in the future (NParks has 1400, 1500 and 1753) are errors: they're dropped, with the ages worked out from them (such as 625 years for a sapling). An **age of 0** isn't shown (owner's choice, 12 December 2026): NParks gave it to 36,175 trees on 12 December 2026, 1,934 of them with trunks at least 1 m round, and kept it on trees with planting dates as early as April 2025. No girth cutoff would separate real new plantings from the rest without guessing, since ages 1, 3 and 5 also include thousands of trunks over 1 m.
- **Names** are NParks'. Some records hold a placeholder where a name wasn't recorded: the common names "Tree" (24 species on 11 December 2026), "Palm" (4, one of them not a palm) and "Unknown" (3), codes such as "ZZ-Native sp", the scientific name "Wild Species" for a tree whose species wasn't identified, and "Genus Species" where only the genus is known. The site shows the scientific name instead of a placeholder common name, "Species not identified" for "Wild Species", and "Genus sp." for a genus alone (`public/names.js`, used by the app and the Worker, tested in `tests/names.test.mjs`). The CSV keeps NParks' text. Park names are title-cased from NParks' capitals, with small words such as "and" and "by" kept lowercase.
- **Species family and origin** come from NParks. Where NParks has none, they're filled from Kew's [World Checklist of Vascular Plants](https://powo.science.kew.org/about-wcvp):
  - Names are matched to one accepted plant. Outdated names are followed to their current one, and same-name clashes are settled by the author name. A match that stays unclear is skipped.
  - **Family** follows NParks' naming wherever NParks already lists the genus.
  - **Origin** is only ever filled as *non-native*, and only when the plant's entire native range is outside Asia. Being native to the region doesn't make a plant native to Singapore, so "native" is never inferred; those species stay unknown.
  - **Accuracy is checked on every update** by hiding NParks' own answers and comparing. In testing, family matched 99.8% (the rest were renamed families, such as Cordiaceae → Boraginaceae) and origin matched 100%. If a check falls below its bar, that field isn't filled.
  - The app labels every value that came from Kew.
- **Implausible measurements** are flagged, not hidden. A tree is flagged when its recorded girth and height can't both be right: a trunk wider than 0.3× the tree's height. About 20 trees in the whole inventory are flagged. Figs (aerial roots), palms, pandans and bamboo are exempt, because they're measured around a whole clump. Flagged trees show a warning and no carbon estimate.
- **Recent changes** come from comparing each update with the one before it, by NParks' tree ID.
  - A tree that's no longer listed isn't always felled: it may have been re-recorded under a new ID.
  - If more than 5% of trees appear or disappear in one update, it's treated as a data problem and nothing is logged.
  - The log covers about six months.
- **Stations**: an MRT or LRT station is the centre of its exits; its tree count is the trees within 250 m.
- **Trails** count the trees within 15 m of the route. A tree can be on several. Nature reserve trails aren't listed: the inventory records managed trees, not the forest, so their counts would be misleadingly small.
- **Trees per resident** uses the 2020 census, which counts residents only, so business and industrial areas score high. Areas with under 1,000 residents get no figure.
- **Weather** is shown on tree pages, parks, planning areas, subzones and roads up to 3 km across (measured from the middle of the place's bounding box), and around any spot. Trails, park connectors, constituencies and longer roads get none, since one reading can't describe them. Distances under 1 km are shown to the nearest 100 m, because the point sent is rounded to about 100 m. It comes live from NEA's real-time feeds on data.gov.sg (`src/weather.ts`, tested in `tests/weather.test.mjs`). Each reading is shown with where it's from and when, and is dropped once it's older than its feed's normal interval allows:
  - *Air temperature*: nearest station, under 30 minutes old.
  - *Heat stress*: wet-bulb globe temperature at the nearest station, with NEA's own rating (Low, Moderate, High); under 45 minutes old.
  - *2-hour forecast*: NEA's forecast for the forecast area whose centre is nearest, shown only while it's valid.
  - *Rain*: the last 5 minutes at the nearest rain gauge, shown only when it recorded rain (no rain shown is not a claim that it's dry); under 20 minutes old.
  - *Lightning*: the nearest strike NEA recorded within 10 km in the last 15 minutes, with its time and type, and how many there were. The 10 km is our choice, not an NEA threshold, so the distance itself is shown.
  - *UV index*: NEA's single hourly reading for Singapore, measured at Changi, with the WHO exposure category (Low 0-2, Moderate 3-5, High 6-7, Very high 8-10, Extreme 11+); not shown when it's 0 or over 2.5 hours old.
  - *PM2.5*: the 1-hour reading for the NEA region (north, south, east, west, central) whose centre is nearest, with NEA's band (Normal up to 55 µg/m³, Elevated 56-150, High 151-250, Very high above 250) and NEA's advice for that band; under 2 hours old. The region is named, since NEA doesn't publish the regions' boundaries in this feed.

  None of these measures how much trees cool a place. Each feed is fetched at most once every two minutes per data centre, whoever asks (visitors, the hourly check and `/status` share one cache), and never stored, so they add no database cost. data.gov.sg allows 12 real-time requests per 10 seconds with a development key and 30 with a production key; after a refusal (HTTP 429) the Worker waits 20 seconds before asking again, and the card leaves that reading out meanwhile. An hourly check (`checkNea` in `src/worker.ts`) confirms every feed still gives what the card needs; a problem lasting over an hour opens a GitHub issue through the *NEA feed alert* workflow, and recovery closes it. The Worker sends the optional `DATAGOVSG_API_KEY` secret with NEA requests if it's set.
- **Amenities** are named by their type; NParks' own labels are shown as the description.
- **Freshness**: the data is rebuilt once a week. The app shows the date of the last update, and says so if an update is overdue.

## Privacy

- No accounts, no cookies set by TreeNerd, and nothing you type is stored.
- Your location is only used when you tap "Near me". It's rounded to about 10 m in your browser, then sent to TreeNerd to find the trees around that point. TreeNerd doesn't log or store it.
- Address searches are passed to [OneMap](https://www.onemap.gov.sg) to find the location.
- Visits are counted with Cloudflare Web Analytics, which is cookieless and doesn't track individuals.

## Development

```bash
npm ci && npm test && npx tsc --noEmit                    # unit tests and type check
npx playwright install chromium && npm run test:e2e       # API and browser tests on a fixture site
pip install --require-hashes -r pipeline/requirements.lock
python -m unittest discover -s tests                      # pipeline tests
```

## Updates

New features and fixes are listed in the [changelog](CHANGELOG.md) and posted to the [Telegram channel](https://t.me/treenerd) when they go live.

## Feedback

Ideas, bugs or questions: join our [Telegram channel](https://t.me/treenerd). To report a vulnerability, see [SECURITY.md](SECURITY.md). For mistakes in the tree data itself (wrong species, felled trees), contact NParks; fixes flow into TreeNerd at the next update.

## Data & attribution

- Tree data: [Trees.sg](https://treessg.nparks.gov.sg) © National Parks Board
- Boundaries, parks and heritage data: [data.gov.sg](https://data.gov.sg), under the [Singapore Open Data Licence](https://data.gov.sg/open-data-licence)
- Roads © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL](https://opendatacommons.org/licenses/odbl/). The derived tree-to-road assignments are available under the ODbL.
- Basemap and address search: [OneMap](https://www.onemap.gov.sg) © Singapore Land Authority
- MRT and LRT station exits, cycling paths: Land Transport Authority, via [data.gov.sg](https://data.gov.sg)
- Park connector routes and park amenities: National Parks Board
- Hawker centres and live air temperature: National Environment Agency, via data.gov.sg
- Historic sites and national monuments: National Heritage Board, via data.gov.sg
- Road descriptions: National Library Board (Streets and Places), via data.gov.sg
- Residents: Census of Population 2020, Department of Statistics, via data.gov.sg
- Wood density: [Global Wood Density Database v.2](https://doi.org/10.5281/zenodo.16919509), Fischer et al. 2026 ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/))
- Missing species families and origins: [WCVP](https://powo.science.kew.org/about-wcvp), World Checklist of Vascular Plants, facilitated by the Royal Botanic Gardens, Kew ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/))
- Libraries: MapLibre GL JS and PMTiles (BSD-3-Clause)

TreeNerd is an independent project and isn't affiliated with or endorsed by NParks or any government agency.
