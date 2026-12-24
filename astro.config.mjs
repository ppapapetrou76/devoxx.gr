import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import siteData from './src/data/site.json' with { type: 'json' };

// SITE and BASE are set by the GitHub Pages workflow. With the custom domain
// (devoxx.gr) BASE is "/"; on the temporary github.io preview it is "/devoxx.gr".
const base = process.env.BASE || '/';
const prefix = base.replace(/\/$/, '');

// GitHub Pages reports the custom domain as http:// until "Enforce HTTPS" is on.
// Canonical, social and structured-data URLs must always be https.
const site = (process.env.SITE || 'https://devoxx.gr').replace(/^http:\/\//, 'https://');

// Addresses of the old WordPress site, sent to the closest page of this one.
const moved = {
  '/press-kit-2/': '/press-kit/',
  '/register/': '/tickets/',
  '/cfp/': '/call-for-papers/',
  '/venue/': '/#venue',
  '/sponsors/': '/#sponsors',
  '/tracks/': '/#tracks',
  '/program-committee/': '/team/',
  '/practical-tips-info/': '/faq/',
  '/info-for-speakers/': '/call-for-papers/',
  '/schedule/speaker-details/': '/speakers/',
  '/overview/': '/',
  '/mobile-app/': '/',
  '/newsletters/': '/#contact',
  '/buddiesprogram/': '/',
  '/workshop-1/': '/',
};

// The Schedule page is hidden while site.event.schedulePublished is false: no route, no menu link, no sitemap entry, and
// /schedule/ redirects to the homepage. SCHEDULE_PREVIEW=1 (npm run dev:schedule) builds it anyway for a local look;
// then it is marked noindex and kept out of the sitemap.
const schedulePublished = siteData.event.schedulePublished === true;
const scheduleShown = schedulePublished || process.env.SCHEDULE_PREVIEW === '1';
// Old schedule and talk addresses lead to the Schedule page while it exists, and to the homepage while it is hidden.
// '/schedule/' itself is the page's own route, so it is only redirected while the page is hidden.
const scheduleTarget = scheduleShown ? '/schedule/' : '/';
for (const from of [
  '/talk/',
  '/schedule/talks-by-tracks/',
  '/schedule/talks-by-sessions/',
  '/schedule/search-results/',
  '/schedule/wednesday-schedule/',
  '/schedule/thursday-schedule/',
  '/schedule/friday-schedule/',
  '/schedule/my-schedule/',
]) moved[from] = scheduleTarget;
if (!scheduleShown) moved['/schedule/'] = '/';

const schedulePage = () => ({
  name: 'schedule-page',
  hooks: {
    'astro:config:setup': ({ injectRoute }) => {
      if (scheduleShown) injectRoute({ pattern: '/schedule', entrypoint: './src/schedule/page.astro' });
    },
  },
});

export default defineConfig({
  site,
  base,
  trailingSlash: 'always',
  redirects: Object.fromEntries(Object.entries(moved).map(([from, to]) => [from, prefix + to])),
  integrations: [
    schedulePage(),
    sitemap({ filter: (page) => schedulePublished || new URL(page).pathname !== `${prefix}/schedule/` }),
  ],
});
