// Full-page screenshots of the showcase sites, at the window sizes the page frames use.
// Usage: npm run capture [-- nook olga]   (no names = all sites)
import { chromium } from 'playwright';
import sharp from 'sharp';
import { screen } from '../src/izba.ts';

const sites = [
  { name: 'nook', url: 'https://nature-nook.si/' },
  { name: 'olga', url: 'https://apartments-olga.si/' },
  { name: 'ingreen', url: 'https://ingreen-house.si/' },
  { name: 'rose-in-winter', url: 'https://roseinwinter.com/' },
];

const only = process.argv.slice(2);
const browser = await chromium.launch();
for (const site of sites.filter(({ name }) => !only.length || only.includes(name))) {
  for (const [kind, viewport] of Object.entries(screen)) {
    const phone = kind === 'mobile';
    const context = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone, locale: 'en-GB', reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.goto(site.url, { waitUntil: 'load' });
    // Scroll to the bottom and back so lazy images and scroll effects load.
    await page.evaluate(async () => {
      for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight / 2) {
        scrollTo(0, y);
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      scrollTo(0, 0);
      await document.fonts.ready;
    });
    // Not "network idle": embedded maps keep requests open.
    // Hidden lazy images (closed galleries…) never load, so only wait for shown ones.
    await page.waitForFunction(() => [...document.images].every((img) => img.complete || !img.offsetParent), null, { timeout: 20_000 });
    await page.waitForTimeout(1000);
    // Full-page capture leaves embedded maps (cross-site iframes) blank off screen,
    // so shoot each one while it is on screen and paste it back in at the same spot.
    const frames = [];
    for (const frame of await page.locator('iframe').all()) {
      const box = await frame.evaluate((element) => {
        element.scrollIntoView({ block: 'center' });
        const { left, top, width, height } = element.getBoundingClientRect();
        return { left: Math.round(left), top: Math.round(top + scrollY), width: Math.round(width), height: Math.round(height) };
      });
      if (!box.width || !box.height) continue;
      await page.waitForTimeout(3000);
      frames.push({ input: await frame.screenshot(), left: box.left, top: box.top });
    }
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(500);
    const file = `src/assets/projects/${site.name}-full-${kind}.webp`;
    const full = await page.screenshot({ fullPage: true, animations: 'disabled' });
    await sharp(full).composite(frames).webp({ quality: 90 }).toFile(file);
    const { width, height } = await sharp(file).metadata();
    console.log(`${file}  ${width}×${height}`);
    await context.close();
  }
}
await browser.close();
