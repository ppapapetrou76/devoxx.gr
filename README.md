# devoxx.gr

Static version of the Devoxx Greece website, built with [Astro](https://astro.build) and deployed to GitHub Pages.

## Run it locally

```sh
npm install
npm run dev            # http://localhost:4321
npm run build          # production build into dist/
npm run dev:schedule   # dev server with the Schedule page switched on even when `schedulePublished` is `false`
```

The images are committed under `public/images/`. `npm run fetch-assets` downloads any image listed in `scripts/assets.txt` that is missing; the deploy workflow runs it as a safety net.

New photos get a resized WebP copy, and the pages reference the `.webp`:

```sh
npm run webp -- public/images/atmosphere/new-photo.jpg            # max 1200 px wide
npm run webp -- --width 1920 public/images/hero-4.jpg             # hero photos
npm run webp -- --square 240 public/images/committee/jane-doe.jpg # committee photos
```

## Where things live

| What | Where |
| --- | --- |
| Menu, announcement bar, hero text, stats, footer links, event dates and links | `src/data/site.json` |
| Homepage content: session types, tracks, photos, important dates, tickets, sponsors, venue | `src/data/home.json` |
| Program committee (name, title, photo, bio) | `src/data/committee.json` |
| Confirmed speakers (synced daily from the CFP app; change them there) | `src/data/speakers.json` |
| Schedule (synced daily from the CFP app; the page is shown while `schedulePublished` in `site.json` is `true`) | `src/data/schedule.json`, page in `src/schedule/` |
| Homepage layout | `src/pages/index.astro` |
| Team, Speakers, Sponsorships and Press Kit pages | `src/pages/team.astro`, `speakers.astro`, `sponsorships.astro`, `press-kit.astro` |
| The page of each speaker (`/speakers/<slug>/`) | `src/pages/speakers/[slug].astro` |
| Text pages (FAQ, Code of Conduct, ...): one HTML file each, the file name is the URL | `src/content/pages/` |
| Text page titles | `src/data/pages.json` |
| Header, footer, `<head>` | `src/layouts/Base.astro` |
| Colours, fonts, layout | `src/styles/global.css` |
| Images | `public/images/` |

Common edits:

- **Ticket batch changes:** in `src/data/home.json` set the tier's `state` to `on-sale`, `upcoming` or `sold-out` and update `status` and `cta`. Update `announcement` in `src/data/site.json` to match.
- **New sponsor:** add it under `sponsors.tiers` in `src/data/home.json`, e.g. `{ "name": "Platinum", "sponsors": [{ "name": "Acme", "logo": "/images/sponsors/acme.png", "href": "https://acme.example" }] }`.
- **New text page:** drop `my-page.html` in `src/content/pages/` and add its title to `src/data/pages.json`. It is served at `/my-page/`.

## Contributing

- Use Node 22.23.4 or newer (`nvm install` reads `.nvmrc` and gets the latest 22).
- Never push to `main`: every push there deploys straight to production.
- Work on a branch and open a pull request. The PR template has a short checklist.
- The **Build** check runs `npm run build` on every pull request and must pass.
- Pull requests are squash-merged. Titles are short imperative sentences ("Add Tickets page").
- Claude Code users get shared project settings from `.claude/settings.json` and the dev server preview
  from `.claude/launch.json`. Put personal overrides in `.claude/settings.local.json`, which is not committed.

## Deploy

Pushing to `main` runs `.github/workflows/deploy.yml`, which builds the site and publishes it to GitHub Pages.
In the repository settings, **Pages → Source** must be **GitHub Actions**.

The site is live on `https://devoxx.gr`, served by GitHub Pages behind Cloudflare.
