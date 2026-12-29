# Realty vs. Reality

**Live site:** https://realtyreality.realtyvsreality.workers.dev

Compares a house's asking price (Realty) with its early 2020, pre-Covid value plus 4% a year (Reality). People can comment, say
what they'd pay, tag the work done, and post houses.

## Run it on your own computer

You need [Node.js](https://nodejs.org) 22.13 or newer. There is nothing to install.

```bash
npm start
```

Open http://localhost:3000. The first run adds nine made-up sample houses, labeled as samples.

```bash
npm test
```

## Settings and secrets

```bash
cp .env.example .env
```

On your computer, every key and password goes in `.env`. On Cloudflare, `ADMIN_TOKEN` goes in the dashboard as a
Secret, and the RentCast key never goes there at all. The `.env` file is git-ignored, only the server reads it, and nothing
in it is ever sent to a browser. A test fails if browser code so much as mentions a secret.

| Setting | What it does |
|---|---|
| `RENTCAST_API_KEY` | Lets `npm run import` fetch real listings |
| `ADMIN_TOKEN` | Password for `/admin`. Blank switches admin off |
| `STREETVIEW_KEY` | Google key for curbside photos. Blank shows the drawing and a link to Street View |
| `SEED_SAMPLES` | `false` removes the sample houses. Do this before launch |
| `SECURE_COOKIES` | `true` once the site is on HTTPS |
| `TRUST_PROXY` | `true` only behind one reverse proxy that sets `X-Forwarded-For` |
| `PORT`, `DB_PATH` | Where it listens, and where the database file lives |

## Bring in real houses

```bash
npm run import -- --city Phoenix --state AZ --limit 10
```

Treasure Valley, 30 houses, starting from 2022, using at most 45 requests:

```bash
npm run import -- --near 43.60,-116.35 --near 43.60,-116.62 --radius 12 --limit 30 --since 2022 --max-calls 45
```

`--zip 83702` and `--address "123 Main St, Boise, ID 83702"` also work.

The importer uses [RentCast](https://www.rentcast.io/api): one request per search (up to 500 listings), then one
per house for sales and tax assessments. Houses relisted for more than before go first. New construction is skipped. `--limit` is how many houses to save. `--max-calls` is the most requests it may spend.

### The pre-Covid starting point

`startOf` in `public/js/math.js` picks the number Reality grows from. Nothing extra is stored: it's worked out from the tax
assessments already in the `prices` table each time a page loads. Best first:

1. **A real 2020 or 2019 tax assessment.**
2. **An estimate for early 2020**, for Boise-area houses built before 2020. It takes the earliest assessment after 2020 and
   moves it back with the federal [house price index for Boise](https://fred.stlouisfed.org/series/ATNHPIUS14260Q):
   `assessment × index in early 2020 ÷ index in the assessment year`, rounded to the nearest $1,000.
3. **The last known price** (below), for every other house.

Estimates are marked as estimates on the cards, the house page and the graph (dashed line, hollow dot). They assume a house
rose with the area, so they can't see remodels, additions or rezoning. **Don't quote one as a fact about a single house.**

When a county sends the real numbers, add them to `prices` as `assessed`, dated January 1 of that year. The estimate goes away by itself.

Each spring, add the new first-quarter number to `BOISE` in `math.js`, and update `latest`.

### Last known price

Normally the last recorded sale. Idaho, Texas and some other states keep most sale prices private. With `--since 2022` the
importer uses the first of these it finds, from 2022 on:

1. the last public sale price
2. if it sold for a private price, what it was listed for just before that sale
3. a 2022 list price
4. the earliest assessed value

The house page says which was used. A list price is not a sale price: the house may have sold for more or less.

It skips a house, and says why, when it can't find a starting price.

## How it works

The same site runs two ways. On your computer, Node serves it and the database is a file. On Cloudflare, a Worker
answers `/api/`, Cloudflare serves everything in `public/`, and the database is D1.

```
RentCast ──> scripts/import.js ──┐
"Post a house" form ──> /admin ──┼──> database ──> server/app.js ──> browser
sample houses ───────────────────┘
```

| File | Job |
|---|---|
| `public/js/math.js` | All the math. The server and browser share this one file |
| `server/catalog.js` | The improvements, and their estimated costs. **Edit this one freely** |
| `server/rentcast.js` | Fetches and cleans RentCast data |
| `server/streetview.js` | Curbside photos from Google Street View |
| `server/ada-county.js` | This year's assessed values for Ada County, Idaho |
| `server/schema.sql` | The database tables |
| `server/db.js` | Database queries |
| `server/app.js` | API, input checks, rate limits, admin. Shared by both versions |
| `worker.js`, `wrangler.jsonc`, `public/_headers` | The Cloudflare version: entry point, setup, security headers |
| `server/index.js`, `server/node-server.js`, `server/open.js` | The Node version: entry point, web server, database file |
| `scripts/export.js` | Copies imported houses from your computer to the live site |
| `server/seed.js` | The sample houses |
| `public/js/app.js` | The pages |
| `public/js/atlas.js` | The map, and the flight into a listing |
| `public/js/chart.js` | The graph |
| `public/js/camera.js` | Reads the camera angle out of a Google Street View link |
| `public/js/house-art.js` | The before-and-after house drawings, and the roofline behind listings |

### The math

- `Reality = starting point × 1.04 ^ years since then`. The graph's shaded band uses 1.03 and 1.05.
- `Gap = asking price − Reality`.
- **"They want"** on each improvement is the gap split by likely cost. If gray paint is 30% of the likely cost, it
  gets 30% of the gap. Sellers don't publish this, so the page says it's our arithmetic.
- **"Reaches the asking price in"** is the year 4% growth would catch up with the asking price.
- A **quick flip** asks for more than 4% a year since the last known price (not since 2020), and was either relisted within 24 months of being bought, or relisted for at
  least 15% more than its last list price.
- Sales under $10,000 are ignored. They're usually family transfers recorded at $10.

The improvement costs are rough guesses, not quotes. Change them in `server/catalog.js`.

### Curbside photos

Every real house page has a **See it on Google Street View** button. It's a plain link: no key, no cost.

With a `STREETVIEW_KEY`, house pages and the front page show the photo itself. An uploaded photo always wins, and the drawing stays if Google
has nothing within 150 meters. How it works:

1. The browser asks this site, never Google, so visitors can't see the key.
2. The server asks Google whether a photo exists, then passes it along. Nothing is saved, because Google doesn't allow it.
3. The site stops at 300 photos a day, which keeps it under Google's free 10,000 a month. After that, drawings come back.

**Wrong angle?** Open the house in Google Street View on a computer, turn and zoom until it looks right, copy the link from
the address bar, and paste it under **Aim the Street View camera** in `/admin`. **Use Google's angle** undoes it, and
**Use the drawing** turns Street View off for that house.

To get a key: create a [Google Cloud](https://console.cloud.google.com) project with billing on, enable **Street View Static
API**, and make an API key restricted to that one API. Set a daily quota of 300 there too, as a second safety net. On
Cloudflare, add it under **Settings → Variables and Secrets** as a **Secret** named `STREETVIEW_KEY`.

**What uses up photos.** Each photo shown is one pull from Google, for every visitor. The front page pulls a photo only when
its card scrolls into view, and reuses it until the tab is closed or reloaded. Photos you upload never use a pull.

Google doesn't allow Street View photos on the same screen as another company's map. So on the front page the map sits
on the right of the first houses (on top, on a phone). Street photos come in on the cards once the map has scrolled away.
**Hide map** shows them right away. Houses beside the map show just their numbers.

### The numbers on top

Total asking price, total reality, the median gap, and the median rise since early 2020. Searching or filtering updates them.

### Opening a listing

1. Clicking a house clears the front page and shows the map with every house on it.
2. The map flies down to that house while the listing loads (`public/js/atlas.js`).
3. The listing slides up over the map. **Back** at the top right returns to the same spot on the front page.
4. If the house has a Street View photo, the map fades to a plain roofline first, then the photo appears. That keeps to
   Google's rule above. **Show map** swaps the map back in, with the drawing in place of the photo.

People who ask their device for less motion skip the flight. Each flight loads about 200 map tiles on a big screen.

### What users would pay

Each listing has a **What would you pay?** box. The page shows the average, how far that is from the asking price, and a dot
for every price posted. The front page shows the average too.

- Each visitor gets one price per house. Posting again changes it.
- Prices must be between a tenth of the asking price and double it, so a $1 joke can't wreck the average.
- One internet connection can post or change a price 10 times a day per house.
- Prices are anonymous. They're kept in the `offers` table, which the server creates by itself the first time it runs.

### The community parts

- No accounts. A visitor picks a name and comments.
- Data services don't say what a flipper did, so visitors tag it. A tag counts once two different networks agree.
- Photos can be added when posting a house, or from `/admin`. Each needs a credit. They are resized in the browser,
  which also removes the location phones store. Houses without a photo get a drawing, and
  only quick flips get the gray before-and-after version.
- Posted houses wait in `/admin` until you publish them, with a source link so you can check the numbers.
- Three reports hide a comment until an admin looks. Reported houses show up in `/admin`.
- Comments with links, emails or phone numbers are refused, and posting is rate-limited.

## Before you launch: the risky parts

This is not legal advice. Have a lawyer look before real addresses go up.

1. **Owners.** Addresses and values are public, but false statements about a person can still get you sued. The site
   never stores owner or agent names. Watch the comments.
2. **Zillow and Redfin block automated visits**, and Zillow's terms are widely reported to forbid scraping. This project doesn't scrape them.
3. **RentCast display rights.** We couldn't confirm that every plan allows public display. Ask them.
4. **Photos.** A photo you took from the street is yours to post. Someone else's listing photo usually isn't, even on a site
   that makes no money.
5. **`ADMIN_TOKEN` controls the whole site.** Make it long and random. Cloudflare handles HTTPS and secure cookies; on any
   other host, use HTTPS and set `SECURE_COOKIES=true`.

### Three ways to get real data

| Option | Good | Bad |
|---|---|---|
| RentCast (built in) | Listings, sales and taxes from one key | Paid past a small free tier; display rights need confirming |
| A direct MLS feed (RESO Web API) | The official source | Usually needs a licensed broker and MLS approval, and MLS rules may restrict comments beside listings |
| Community posts plus county records | Free, already built in | Slower, and you check each one |

## Put it online with Cloudflare

Cloudflare watches this repo and publishes every push to `main`. The database is separate, so publishing never
touches houses, comments or photos. Connecting a repo doesn't publish by itself: the next push does.

1. In the [Cloudflare dashboard](https://dash.cloudflare.com/?to=/:account/workers-and-pages), choose **Create application**, then import this repository.
2. Name it `realtyreality`, exactly as in `wrangler.jsonc`. Set the production branch to `main`. Leave the build command
   empty and the deploy command as `npx wrangler deploy`.
3. After it deploys, open **Settings → Variables and Secrets**, add `ADMIN_TOKEN` with the type **Secret**, and paste a
   long random password. Until then, `/admin` is switched off.

Using your own copy? Create a D1 database, put its ID in `wrangler.jsonc` (an ID is not a password), and load the tables:

```bash
npx wrangler d1 execute realtyreality --remote --file server/schema.sql
```

### Add more houses to the live site

Import them on your computer first, then:

```bash
npm run export
```

```bash
npx wrangler d1 execute realtyreality --remote --file data/houses.sql
```

Running it again refreshes prices. It doesn't touch comments, tags or photos, and it won't bring back a hidden house.
Both the database file and `houses.sql` are git-ignored.

### Try the Cloudflare version before publishing

```bash
npx wrangler d1 execute realtyreality --local --file server/schema.sql
```

```bash
npx wrangler dev
```

### Other hosts

Any host that runs Node and keeps its disk works too: run `npm start` and back up `data/realty.db`.

### The map

The map uses OpenStreetMap's free public tiles, which are meant for light traffic. Switch to a paid tile service if
the site takes off: change the tile address in `public/js/app.js` and the image rule in both `server/app.js` and
`public/_headers`.

## Credits

[Leaflet](https://leafletjs.com) (BSD-2) and [Archivo](https://github.com/Omnibus-Type/Archivo) (OFL) are bundled
with their licenses. Map data © OpenStreetMap contributors.
