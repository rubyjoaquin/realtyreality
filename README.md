# Realty vs. Reality

A community site that roasts house flips with arithmetic.

- **Realty** is what they're asking.
- **Reality** is what they paid, plus 4% a year.

Each house page shows what it was bought for, what was done to it, a graph of the price against
ordinary 3–5% growth, what it should cost at 4%, and a comment section.

## Run it

You need [Node.js](https://nodejs.org) 22.13 or newer. There is nothing to install.

```bash
npm start
```

Open http://localhost:3000. The first run adds nine made-up sample houses, clearly labeled as samples.

```bash
npm test
```

## Settings and secrets

```bash
cp .env.example .env
```

Every key and password goes in `.env`. That file is git-ignored, only the server reads it, and nothing
in it is ever sent to a browser. A test fails if browser code so much as mentions a secret.

| Setting | What it does |
|---|---|
| `RENTCAST_API_KEY` | Lets `npm run import` fetch real listings |
| `ADMIN_TOKEN` | Password for `/admin`. Blank switches admin off |
| `SEED_SAMPLES` | `false` removes the sample houses. Do this before launch |
| `SECURE_COOKIES` | `true` once the site is on HTTPS |
| `TRUST_PROXY` | `true` only behind one reverse proxy that sets `X-Forwarded-For` |
| `PORT`, `DB_PATH` | Where it listens, and where the database file lives |

## Bring in real houses

```bash
npm run import -- --city Phoenix --state AZ --limit 10
```

`--zip 85004` and `--address "123 Main St, Phoenix, AZ 85004"` also work.

The importer uses [RentCast](https://www.rentcast.io/api). It makes one call for the active listings, then one
per house for recorded sales and tax assessments, so `--limit 10` uses at most 11 calls. It stops at that number.
Check RentCast's current plans before running big imports.

Running it again updates asking prices. It does not remove houses that have since sold; hide those in `/admin`
after someone reports them.

It skips a house, and says why, when there is no usable sale price. **About a dozen states, including Texas, don't
make sale prices public**, so expect many skips there.

> The importer was written from RentCast's published field names and tested with stand-in data. It has not yet
> been run against the live service. Try `--limit 2` first.

## How it works

```
RentCast ──> scripts/import.js ──┐
"Post a house" form ──> /admin ──┼──> SQLite file ──> server/app.js ──> browser
sample houses ───────────────────┘
```

| File | Job |
|---|---|
| `public/js/math.js` | All the math. The server and browser share this one file |
| `server/catalog.js` | The improvements, their rough costs and their jokes. **Edit this one freely** |
| `server/rentcast.js` | Fetches and cleans RentCast data |
| `server/db.js` | Database tables and queries |
| `server/app.js` | Web server, API, input checks, rate limits, admin |
| `server/seed.js` | The sample houses |
| `public/js/app.js` | The pages |
| `public/js/chart.js` | The graph |
| `public/js/house-art.js` | The before-and-after house drawings |

### The math

- `Reality = purchase price × 1.04 ^ years since purchase`. The graph's shaded band uses 1.03 and 1.05.
- `Gap = asking price − Reality`.
- **"They want"** on each improvement is the gap split by likely cost. If gray paint is 30% of the likely cost, it
  gets 30% of the gap. Sellers don't publish this, so the page says it's our arithmetic.
- **"Makes sense in 2041"** is the year 4% growth would catch up with the asking price.
- A **quick flip** was relisted within 24 months for more than it cost.
- Sales under $10,000 are ignored. They're usually family transfers recorded at $10.

The improvement costs are rough guesses, not quotes. Change them in `server/catalog.js`.

### The community parts

- No accounts. A visitor picks a name and comments.
- Data services don't say what a flipper did, so visitors tag it. A tag counts once two different networks agree.
- Posted houses wait in `/admin` until you publish them, with a source link so you can check the numbers.
- Three reports hide a comment until an admin looks. Reported houses show up in `/admin`.
- Comments with links, emails or phone numbers are refused, and posting is rate-limited.

## Before you launch: the risky parts

This is not legal advice. Have a lawyer look before real addresses go up.

1. **Real people own these houses.** Joking about a price is much safer than calling a seller names or stating
   something false. The site never stores owner or agent names, and its jokes target the price. Watch the comments.
2. **Don't scrape Zillow.** Its terms are widely reported to forbid it. Nothing here touches Zillow.
3. **Check that your RentCast plan allows public display.** We couldn't confirm this. Ask them in writing.
4. **Listing photos are copyrighted.** That's why every house gets a drawing.
5. **Use HTTPS**, set `SECURE_COOKIES=true`, and give `ADMIN_TOKEN` a long random value.

### Three ways to get real data

| Option | Good | Bad |
|---|---|---|
| RentCast (built in) | Listings, sales and taxes from one key | Paid past a small free tier; display rights need confirming |
| A direct MLS feed (RESO Web API) | The official source | Usually needs a licensed broker and MLS approval, and MLS rules may restrict comments beside listings |
| Community posts plus county records | Free, already built in | Slower, and you check each one |

## Hosting

Any host that runs Node and keeps a disk between restarts will do. The database is one file, `data/realty.db`:
back it up. Hosts that wipe the disk on each deploy will lose your comments.

The map uses OpenStreetMap's free public tiles, which are meant for light traffic. Switch to a paid tile service if
the site takes off: change the tile address in `public/js/app.js` and the image rule at the top of `server/app.js`.

## Credits

[Leaflet](https://leafletjs.com) (BSD-2) and [Archivo](https://github.com/Omnibus-Type/Archivo) (OFL) are bundled
with their licenses. Map data © OpenStreetMap contributors.
