import assert from "node:assert/strict";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import test from "node:test";

const siteUrl = "https://pumpsync.ericslutz.dev";
const appRepo = "https://github.com/eslutz/PumpSync";

async function page(path) {
  return readFile(`_site/${path}`, "utf8");
}

function linksFrom(block) {
  return Array.from(block.matchAll(/<a\s+[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gs), ([, href, label]) => ({
    href,
    label: label.replace(/<[^>]+>/g, "").trim(),
  }));
}

function requiredBlock(pageHtml, pattern, label) {
  const match = pageHtml.match(pattern);
  assert.ok(match, `${label} should render`);
  return match[1];
}

test("the Pages upload contains no linked files or unexpected hidden content", async () => {
  const output = await readdir("_site", { recursive: true, withFileTypes: true });
  const hidden = [];
  for (const entry of output) {
    const path = relative("_site", join(entry.parentPath, entry.name));
    assert.ok(entry.isFile() || entry.isDirectory(), "Unexpected file type at " + path);
    if (entry.isFile()) {
      assert.equal((await lstat(join("_site", path))).nlink, 1, "Unexpected hard link at " + path);
    }
    if (entry.name.startsWith(".")) hidden.push(path);
  }
  assert.deepEqual(hidden, [".nojekyll"]);
  assert.equal((await page("CNAME")).trim(), new URL(siteUrl).hostname);
});

test("required public routes render", async () => {
  const routes = [
    "index.html",
    "support/index.html",
    "privacy/index.html",
    "terms/index.html",
    "privacy/data-deletion/index.html",
    "accessibility/index.html",
    "age-suitability/index.html",
  ];

  for (const route of routes) {
    const html = await page(route);
    assert.match(html, /<main id="main" tabindex="-1"/, `${route} should include main content`);
  }
});

test("custom 404 page is emitted at the site root for GitHub Pages", async () => {
  const html = await page("404.html");

  assert.match(html, /Page not found/);
  assert.doesNotMatch(html, /rel="canonical"/, "error pages should not declare a canonical URL");
  assert.doesNotMatch(html, /property="og:/, "error pages should not declare social metadata");
});

test("home page navigation matches the PumpSync support pattern", async () => {
  // Deliberate fixed contract: the header nav's links and their order are a
  // shared pattern across the PumpSync sites; change this test only when the
  // nav itself is intentionally changed.
  const html = await page("index.html");
  const nav = requiredBlock(html, /<ul class="nav-links">([\s\S]*?)<\/ul>/, "main navigation links");

  assert.deepEqual(linksFrom(nav), [
    { href: "/support/", label: "Support" },
    { href: "/privacy/", label: "Privacy" },
    { href: `${appRepo}/discussions`, label: "Discussions" },
    { href: `${appRepo}/wiki`, label: "Wiki" },
  ]);
});

test("site chrome uses the PumpSync app icon assets", async () => {
  const html = await page("index.html");
  const manifest = JSON.parse(await page("manifest.webmanifest"));
  const favicon = await readFile("_site/favicon.ico");

  assert.match(html, /<link rel="icon" href="\/favicon\.ico" sizes="any">/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="16x16" href="\/assets\/favicon-16\.png">/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="32x32" href="\/assets\/favicon-32\.png">/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="48x48" href="\/assets\/favicon-48\.png">/);
  assert.match(html, /<link rel="apple-touch-icon" sizes="180x180" href="\/assets\/apple-touch-icon\.png">/);
  assert.match(html, /<img src="\/assets\/pumpsync-logo\.png"[^>]*alt=""[^>]*width="36"[^>]*height="36"/);
  assert.deepEqual(manifest.icons, [
    { src: "/assets/icon-192.png", sizes: "192x192", type: "image/png" },
    { src: "/assets/icon-512.png", sizes: "512x512", type: "image/png" },
    { src: "/assets/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ]);
  assert.ok(favicon.length > 0);
  await assert.rejects(readFile("_site/assets/pumpsync-mark.svg"));
});

test("brand typefaces are self-hosted, licensed, and preloaded on every route", async () => {
  // The house typography convention (AGENTS.md) was lost once already: the
  // stylesheet named a font it never loaded, and a cleanup pass then removed
  // the name, leaving no trace that a brand face was ever intended. This test
  // is the guard against that happening again.
  const routes = [
    "index.html",
    "support/index.html",
    "privacy/index.html",
    "terms/index.html",
    "privacy/data-deletion/index.html",
    "accessibility/index.html",
    "age-suitability/index.html",
  ];

  for (const route of routes) {
    const html = await page(route);
    for (const font of ["MonaSans", "HubotSans"]) {
      assert.match(
        html,
        new RegExp(`<link rel="preload" href="/assets/fonts/${font}\\.woff2" as="font" type="font/woff2" crossorigin>`),
        `${route} should preload ${font}.woff2`,
      );
    }
  }

  const css = await page("assets/styles.css");
  assert.match(css, /@font-face\s*\{[^}]*font-family: "Mona Sans"/, "Mona Sans should be declared");
  assert.match(css, /@font-face\s*\{[^}]*font-family: "Hubot Sans"/, "Hubot Sans should be declared");
  assert.match(css, /font-display: swap/, "webfonts should not block first paint");
  assert.match(
    css,
    /font-family: "Mona Sans", ui-sans-serif, system-ui/,
    "body copy should name Mona Sans ahead of the system fallback stack",
  );
  // Deliberate privacy constraint, not a style preference: /privacy/ states the
  // site makes no third-party requests, so every url() must be same-origin.
  assert.doesNotMatch(css, /url\(\s*["']?https?:/, "fonts must be self-hosted, never loaded from a CDN");

  for (const asset of ["MonaSans.woff2", "HubotSans.woff2"]) {
    const bytes = await readFile(`_site/assets/fonts/${asset}`);
    assert.ok(bytes.length > 0, `${asset} should be published`);
  }
  // SIL OFL 1.1 requires the notice to travel with any redistribution.
  const license = await readFile("_site/assets/fonts/OFL.txt", "utf8");
  assert.match(license, /Reserved Font Name "Mona Sans"/);
  assert.match(license, /Reserved Font Name "Hubot Sans"/);
});

test("the social card filename matches its generator and is published", async () => {
  // The card's text is baked into pixels, and social platforms cache og:image by
  // URL. So the generator's OUTPUT and the rendered og:image must never drift:
  // a mismatch either 404s the card or leaves already-scraped links showing
  // stale artwork with no way to refresh them.
  const generator = await readFile("tools/social-card.py", "utf8");
  const output = generator.match(/^OUTPUT = ASSETS \/ "([^"]+)"$/m);
  assert.ok(output, "tools/social-card.py should declare its OUTPUT filename");

  const html = await page("index.html");
  const ogImage = html.match(/<meta property="og:image" content="([^"]+)">/);
  assert.ok(ogImage, "og:image should render");
  assert.equal(
    ogImage[1],
    `${siteUrl}/assets/${output[1]}`,
    "og:image should point at the file the generator writes",
  );

  const card = await readFile(`_site/assets/${output[1]}`);
  assert.ok(card.length > 0, `${output[1]} should be published`);
});

test("footer project and policy links include app repository", async () => {
  const html = await page("index.html");
  const footer = requiredBlock(html, /<nav class="footer-groups"[^>]*>([\s\S]*?)<\/nav>/, "footer groups");
  const links = linksFrom(footer);

  assert.doesNotMatch(footer, /<h2>/, "footer groups use non-heading titles to keep the page heading map clean");
  assert.ok(links.some((link) => link.href === `${appRepo}` && link.label === "GitHub"));
  assert.ok(links.some((link) => link.href === "/privacy/data-deletion/" && link.label === "Data Deletion"));
});

test("content pages render without side menus", async () => {
  const routes = [
    "support/index.html",
    "privacy/index.html",
    "terms/index.html",
    "privacy/data-deletion/index.html",
    "accessibility/index.html",
    "age-suitability/index.html",
  ];

  for (const route of routes) {
    const html = await page(route);
    assert.doesNotMatch(html, /class="side-panel"/, `${route} should not include a side panel`);
    assert.doesNotMatch(html, /class="wrap content-grid"/, `${route} should not use a two-column content grid`);
  }
});

test("required canonical URLs use the public domain and trailing slash", async () => {
  const expected = {
    "index.html": `${siteUrl}/`,
    "support/index.html": `${siteUrl}/support/`,
    "privacy/index.html": `${siteUrl}/privacy/`,
    "terms/index.html": `${siteUrl}/terms/`,
    "privacy/data-deletion/index.html": `${siteUrl}/privacy/data-deletion/`,
    "accessibility/index.html": `${siteUrl}/accessibility/`,
    "age-suitability/index.html": `${siteUrl}/age-suitability/`,
  };

  for (const [route, canonical] of Object.entries(expected)) {
    const html = await page(route);
    assert.match(html, new RegExp(`<link rel="canonical" href="${canonical}">`));
    assert.match(html, /<meta name="description" content=".+">/, `${route} should have a meta description`);
    assert.match(html, /<meta property="og:title" content=".+">/, `${route} should have og metadata`);
  }
});

test("sitemap lists exactly the public routes", async () => {
  const sitemap = await page("sitemap.xml");
  const locs = Array.from(sitemap.matchAll(/<loc>([^<]+)<\/loc>/g), ([, loc]) => loc).sort();
  const expected = [
    `${siteUrl}/`,
    `${siteUrl}/support/`,
    `${siteUrl}/privacy/`,
    `${siteUrl}/terms/`,
    `${siteUrl}/privacy/data-deletion/`,
    `${siteUrl}/accessibility/`,
    `${siteUrl}/age-suitability/`,
  ].sort();

  assert.deepEqual(locs, expected);
});

test("privacy and support pages link to public data deletion instructions", async () => {
  const privacy = await page("privacy/index.html");
  const support = await page("support/index.html");

  assert.match(privacy, /href="\/privacy\/data-deletion\/"/);
  assert.match(support, /href="\/privacy\/data-deletion\/"/);
});

test("public policy describes direct sync and device data removal", async () => {
  const privacy = await page("privacy/index.html");
  const deletion = await page("privacy/data-deletion/index.html");

  assert.match(privacy, /sends them directly to Tandem over HTTPS/);
  assert.match(privacy, /identifiers based on pump events to help Apple Health recognize repeat imports/);
  assert.match(privacy, /Insulin records also indicate basal or bolus delivery/);
  assert.match(privacy, /up to 30 days of sync attempt history/);
  assert.match(deletion, /<h1>Data Deletion<\/h1>/);
  assert.match(deletion, /Tandem account<\/strong> → <strong>Manage connection<\/strong> → <strong>Disconnect Tandem/);
  assert.doesNotMatch(deletion, /Remove account/);
  assert.match(deletion, /Delete App/);
  assert.doesNotMatch(deletion, /App Attest|service tokens|Account and Data Deletion/i);
});

test("privacy contact path uses support page without direct email", async () => {
  // Deliberate editorial policy, not a bug guard: the privacy page routes
  // contact through /support/ instead of publishing a direct email address.
  const privacy = await page("privacy/index.html");

  assert.match(privacy, /For privacy, deletion, or support requests, use the <a href="\/support\/">support page<\/a>\./);
  assert.doesNotMatch(privacy, /mailto:/);
  assert.doesNotMatch(privacy, /support@ericslutz\.dev/);
});

test("support email links use request-specific subjects", async () => {
  const support = await page("support/index.html");
  const deletion = await page("privacy/data-deletion/index.html");

  assert.match(support, /mailto:support@ericslutz\.dev\?subject=PumpSync%20Support/);
  assert.match(deletion, /href="\/support\/"/);
  assert.doesNotMatch(`${support}\n${deletion}`, /PUMPSYNC%20SUPPORT|PUMPSYNC SUPPORT/);
});

test("canonical policy claims render from shared data on required pages", async () => {
  const claims = JSON.parse(await readFile("src/_data/claims.json", "utf8"));
  const requirements = {
    "index.html": ["medicalDisclaimer", "healthkitNoAds", "supportedSources"],
    "support/index.html": ["syncTriggers", "keychainStorage", "regionalSignIn", "localProcessing", "medicalDisclaimer", "doNotSend", "supportedSources"],
    "privacy/index.html": ["syncTriggers", "keychainStorage", "regionalSignIn", "localProcessing", "healthkitNoAds", "medicalDisclaimer"],
    "terms/index.html": ["syncTriggers"],
    "privacy/data-deletion/index.html": ["doNotSend"],
    "accessibility/index.html": ["doNotSend"],
    "age-suitability/index.html": ["syncTriggers", "medicalDisclaimer"],
  };

  for (const [route, keys] of Object.entries(requirements)) {
    const html = await page(route);
    for (const key of keys) {
      assert.ok(html.includes(claims[key]), `${route} should include claims.${key}`);
    }
  }
});

test("rendered pages use public product names and avoid pinned OS versions", async () => {
  // Version numbers go stale with each iOS and iPadOS release.
  const routes = [
    "index.html",
    "support/index.html",
    "privacy/index.html",
    "terms/index.html",
    "privacy/data-deletion/index.html",
    "accessibility/index.html",
    "age-suitability/index.html",
  ];

  for (const route of routes) {
    const html = await page(route);
    assert.doesNotMatch(html, /iOS \d|iPadOS \d|watchOS \d|macOS \d|In iOS:/);
    assert.doesNotMatch(html, /\bHealthKit\b/, `Use Apple Health in public copy on ${route}`);
  }
});

test("rendered pages do not expose stale repo-internal legal paths", async () => {
  const routes = [
    "index.html",
    "support/index.html",
    "privacy/index.html",
    "terms/index.html",
    "privacy/data-deletion/index.html",
    "accessibility/index.html",
    "age-suitability/index.html",
  ];

  for (const route of routes) {
    const html = await page(route);
    assert.doesNotMatch(html, /docs\/legal\/data-deletion\.md/);
    assert.doesNotMatch(html, /docs\/legal\/privacy-policy\.md/);
  }
});

test("credential disclosures include validation, sync, and source inspection", async () => {
  const privacy = await page("privacy/index.html");
  const home = await page("index.html");
  assert.match(privacy, /directly to Tandem over HTTPS to validate your account, sync, or inspect source records/);
  assert.match(home, /directly to Tandem over HTTPS to validate your account, sync, or inspect source records/);
  for (const html of [privacy, home]) {
    assert.doesNotMatch(html, /credentials[^<]*only during an active HTTPS sync request/i);
  }
});

test("new account sign-in can try both regions but sync uses the saved one", async () => {
  for (const route of ["privacy/index.html", "support/index.html"]) {
    const html = await page(route);
    assert.match(html, /US and EU servers/);
    assert.match(html, /rejects your sign-in/);
    assert.match(html, /same email and password/);
    assert.match(html, /Sync uses the saved region/);
  }
});

test("support describes current inspection access without advertising a demo flow", async () => {
  const support = await page("support/index.html");
  assert.match(support, /currently no supported demo mode in the app/);
  assert.match(support, /Connect your Tandem account, then open Settings → Insulin concentration/);
  assert.match(support, /You can inspect records before your first import, even if you haven’t granted Apple Health access/);
  assert.match(support, /Settings → Support and diagnostics → Inspect source data/);
  assert.match(support, /does not save them to Apple Health or change your import history/);
  assert.doesNotMatch(support, /Sample Preview|published demo credentials|demo writes its synthetic|Point the app at the demo server|rollout is pending/);
});

test("privacy accurately describes inspection memory and background behavior", async () => {
  const privacy = await page("privacy/index.html");
  assert.match(privacy, /without saving them to Apple Health or persisting them to disk/);
  assert.match(privacy, /Completed records can remain in memory when you leave the inspection screen or the app backgrounds/);
  assert.match(privacy, /unfinished requests are cancelled/i);
  assert.match(privacy, /current connection and pump account before displaying them again/);
  assert.doesNotMatch(privacy, /cleared when the preview closes|Sample Preview|isolated Keychain namespace|rollout pending/);
});

test("support explains how one concentration applies across an import", async () => {
  const support = await page("support/index.html");
  assert.match(support, /treats the reported insulin amounts as U-100 values/);
  assert.match(support, /one conversion factor to every insulin record in an import, including older records/);
  assert.match(support, /import already in progress keeps its starting setting/);
  assert.match(support, /leaves existing Apple Health records and pump settings unchanged/);
  assert.match(support, /pump’s instructions for compatible insulin/);
});

test("support and privacy cover local duplicate checks and paused imports", async () => {
  const privacy = await page("privacy/index.html");
  const support = await page("support/index.html");
  assert.match(privacy, /import times and keyed hashes of record identifiers/);
  assert.match(privacy, /a second keyed hash ties each record to its pump assignment/);
  assert.match(privacy, /keyed hash of the reported amount, unit and duration/);
  assert.match(privacy, /duplicate history stores no readable amounts or pump identifiers/);
  assert.match(support, /same basal interval after a time zone change/);
  assert.match(support, /reported amount or duration changes/);
  assert.match(privacy, /encrypts your concentration setting, sync details, up to 30 days of sync attempt history, and the app event log/);
  assert.match(privacy, /keys stay in this device’s Keychain and don’t transfer to a new device/);
  assert.match(support, /Saved data unavailable/);
  assert.match(support, /restored a backup on a different device/);
  assert.match(support, /missing after a previous sync/);
  assert.match(privacy, /hashes remain after you disconnect Tandem/);
  assert.match(support, /Keep PumpSync installed/);
  assert.match(support, /Reinstalling the app removes the local history/);
  assert.match(support, /Settings → Insulin concentration/);
  assert.match(support, /saved choice is unreadable/);
  assert.match(support, /linked to your account/);
  assert.match(support, /pauses imports and source inspection/);
});

test("support explains which pump supplies records after a replacement", async () => {
  const support = await page("support/index.html");
  assert.match(support, /Tandem Source shows the latest upload from your current pump/);
  assert.match(support, /only the pump with the most recent activity in Tandem Source/);
  assert.match(support, /Check Tandem Source for records from your previous pump/);
});

test("public pages cover both supported devices and current app actions", async () => {
  const home = await page("index.html");
  const support = await page("support/index.html");
  const deletion = await page("privacy/data-deletion/index.html");
  const access = await page("accessibility/index.html");
  const metadata = JSON.parse(home.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);

  assert.deepEqual(metadata.operatingSystem, ["iOS", "iPadOS"]);
  for (const html of [home, access, deletion]) {
    assert.match(html, /iPhone and iPad|iPhone or iPad/);
  }
  for (const html of [home, support]) {
    assert.match(html, /Start first import/);
    assert.match(html, /Sync now/);
    assert.doesNotMatch(html, /direct-client beta|Copy Support Bundle|Settings → Sync History/);
  }
  assert.match(support, /Settings → Support and diagnostics → Share support bundle/);
  assert.match(support, /Settings → Show history for/);
  assert.match(deletion, /Check again<\/strong>.*<strong>Remove sign-in<\/strong>.*<strong>Remove<\/strong>/);
  assert.doesNotMatch(deletion, /Remove unreadable sign-in/);
});
