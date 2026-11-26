import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Locator, Page } from 'playwright';
import type { Options } from './options.ts';

// Real time between two looks at a state that RavenDB is producing. Not a pause for the viewer.
const POLL_MS = 1000;
// A video keeps the first moments of a longer wait, then a notice tells how much time passed.
const CUT_AFTER_MS = 10000;
const KEPT_MS = 2000;
// Studio rewrites the hash of a route it cannot open, a moment after it loads.
const SETTLE_MS = 2000;
// Studio asks about usage statistics a few seconds after its first page loads.
const USAGE_DIALOG_MS = 10000;

// A terminal for a recorded run of a command. The bottom padding keeps the newest line above the caption.
const TERMINAL = `<!doctype html><title>Terminal</title>
<style>
  html, body { margin: 0; height: 100%; background: #1c1c1c; }
  pre { box-sizing: border-box; height: 100%; margin: 0; padding: 28px 32px 160px; overflow: hidden; color: #d4d4d4;
        font: 20px/1.5 'DejaVu Sans Mono', Menlo, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
  b { color: #8fd18f; font-weight: 400; }
</style>
<pre><b>$ </b></pre>`;

// A page of source code, titled with its file. Comment lines are drawn in green.
const CODE = `<!doctype html><title>Code</title>
<style>
  html, body { margin: 0; height: 100%; background: #1c1c1c; }
  h1 { margin: 0; padding: 24px 32px 0; color: #8a8a8a; font: 400 18px 'DejaVu Sans Mono', Menlo, Consolas, monospace; }
  pre { margin: 0; padding: 16px 32px 160px; color: #d4d4d4; font: 18px/1.4 'DejaVu Sans Mono', Menlo, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
  i { color: #8fd18f; font-style: normal; }
</style>
<h1></h1><pre></pre>`;

const caption = (text: string) => {
  let el = document.getElementById('tour-caption');
  if (!text) return el?.remove();
  if (!el) {
    el = document.createElement('div');
    el.id = 'tour-caption';
    el.setAttribute('role', 'status');
    el.style.cssText =
      'position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:min(900px,90vw);padding:14px 22px;border-radius:10px;' +
      'background:#111;color:#fff;font:600 22px/1.4 system-ui,sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.5);pointer-events:none';
  }
  // An element in full screen hides the rest of the page, so the caption goes inside it.
  (document.fullscreenElement ?? document.body).append(el);
  el.textContent = text;
};

// True when the text is drawn inside the viewport and not under another element such as the caption or a dialog.
// It measures the characters of the text, because a line of a code editor can be wider than the screen.
const drawn = (text: string) =>
  [...document.body.querySelectorAll('*')]
    .filter((e) => e.checkVisibility() && e.textContent?.includes(text) && ![...e.children].some((c) => c.textContent?.includes(text)))
    .some((e) => {
      const range = document.createRange();
      const node = [...e.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.includes(text));
      if (node) range.setStart(node, node.textContent!.indexOf(text)), range.setEnd(node, node.textContent!.indexOf(text) + text.length);
      else range.selectNodeContents(e);
      const rects = [...range.getClientRects()].filter((r) => r.width && r.height);
      return (
        rects.length > 0 &&
        rects.every((r) => {
          if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) return false;
          const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
          return !!hit && (e.contains(hit) || hit.contains(e));
        })
      );
    });

// Brings the text into view: Studio's code editors draw only the lines in view, so the editor that holds the text finds it, which scrolls it.
const reveal = (text: string) => {
  for (const e of document.querySelectorAll<HTMLElement & { env?: { editor?: { find(t: string, o: object): unknown } } }>('.ace_editor')) {
    if (e.env?.editor?.find(text, { wrap: true, caseSensitive: true })) return e.scrollIntoView({ block: 'center' });
  }
  [...document.body.querySelectorAll('*')]
    .find((e) => e.checkVisibility() && e.textContent?.includes(text) && ![...e.children].some((c) => c.textContent?.includes(text)))
    ?.scrollIntoView({ block: 'center' });
};

// Drives one browser page: captions, pauses, deadlines and Studio navigation.
export class Stage {
  private text = '';
  private askedAboutUsage = false;
  // The video starts when the page opens; cuts are in seconds from there.
  private readonly opened = performance.now();
  private readonly cuts: [number, number][] = [];

  readonly page: Page;
  readonly options: Options;

  constructor(page: Page, options: Options) {
    this.page = page;
    this.options = options;
    // The overlay is drawn again on every document, the app's and Studio's.
    page.on('domcontentloaded', () => this.draw());
  }

  private draw() {
    return this.page.evaluate(caption, this.text).catch(() => {});
  }

  // The one place that reads the pace: every viewer pause, caption time and typing delay is scaled here.
  private scaled(ms: number) {
    return ms * this.options.pace;
  }

  pause(ms: number) {
    return this.page.waitForTimeout(this.scaled(ms));
  }

  async say(text: string) {
    this.text = text;
    if (this.page.url().includes('/studio/')) await this.dismissUsageDialog();
    await this.draw();
    await this.pause(1500 + 350 * text.split(' ').length);
  }

  // Brings the control the tour is about to use clear of the caption.
  async show(target: Locator) {
    await target.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await this.pause(500);
  }

  async type(target: Locator, text: string) {
    await this.show(target);
    await target.pressSequentially(text, { delay: this.scaled(40) });
  }

  async click(target: Locator) {
    await this.show(target);
    await target.click();
  }

  // Polls until the probe answers something, then returns it. The message names the state that did not appear.
  async until<T>(what: string, seconds: number, probe: () => Promise<T | null | undefined | false>): Promise<T> {
    const start = performance.now();
    for (;;) {
      const found = await probe().catch(() => null);
      if (found) {
        await this.skip(start);
        return found;
      }
      if (performance.now() > start + seconds * 1000) throw new Error(`${what} did not appear in ${seconds} s`);
      await this.page.waitForTimeout(POLL_MS);
    }
  }

  private async skip(start: number) {
    const now = performance.now();
    if (!this.options.video || now - start < CUT_AFTER_MS) return;
    this.cuts.push([(start + KEPT_MS - this.opened) / 1000, (now - this.opened) / 1000]);
    const s = Math.round((now - start) / 1000);
    const m = Math.round(s / 60);
    await this.page.screencast.showChapter(s < 60 ? `${s} seconds later` : m === 1 ? 'A minute later' : `${m} minutes later`, { duration: 2500 });
  }

  // Writes the recording without the cut waits as tour.mp4 next to it, then deletes the recording. The context must be closed.
  async saveVideo() {
    const recording = await this.page.video()!.path();
    const cut = this.cuts.map(([from, to]) => `between(t,${from},${to})`).join('+') || '0';
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', recording, '-vf', `select='not(${cut})',setpts=N/FRAME_RATE/TB`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', join(dirname(recording), 'tour.mp4')]);
    rmSync(recording);
  }

  // A page of the tour's own on a blank document, so the next visit to any address loads that address again.
  private async drawPage(html: string) {
    await this.page.goto('about:blank');
    await this.page.setContent(html);
  }

  // Replays a recorded run: the first line is typed at the prompt, the output prints line by line.
  async console(log: string) {
    const [command, ...output] = log.trimEnd().split(/\r?\n/);
    await this.drawPage(TERMINAL);
    await this.draw();
    await this.pause(1500);
    for (const c of command) {
      await this.page.evaluate((c) => document.querySelector('pre')!.append(c), c);
      await this.pause(50);
    }
    await this.pause(700);
    for (const line of output) {
      await this.page.evaluate((line) => {
        const pre = document.querySelector('pre')!;
        pre.append(`\n${line}`);
        pre.scrollTop = pre.scrollHeight;
      }, line);
      await this.pause(60);
    }
  }

  async code(file: string, code: string) {
    await this.drawPage(CODE);
    await this.page.evaluate(
      ([file, code]) => {
        document.querySelector('h1')!.textContent = file;
        for (const line of code.split('\n')) {
          const el = document.createElement(/^\s*(\/\/|#)/.test(line) ? 'i' : 'span');
          el.textContent = `${line}\n`;
          document.querySelector('pre')!.append(el);
        }
      },
      [file, code]
    );
    await this.draw();
  }

  async open(path: string) {
    await this.page.goto(this.options.frontend + path);
  }

  // Opens a Studio route and checks the hash route and the title, which Studio rewrites when it cannot open the page.
  async studio(route: string, title: string, params: Record<string, string> = {}) {
    const { studio, database } = this.options;
    const want = decodeURIComponent(route);
    const url = `${studio}/studio/index.html#${route}?&${new URLSearchParams({ ...params, database: database! })}`;
    try {
      // Studio does not reload on a change of the hash alone, so a repeated visit reloads to read the document again.
      const again = this.page.url() === url;
      await this.page.goto(url);
      if (again) await this.page.reload();
    } catch {
      throw new Error(`Studio at ${studio} is not reachable`);
    }
    const shown = async () => {
      const hash = await this.page.evaluate(() => location.hash);
      const route = decodeURIComponent(hash.slice(1).split('?')[0]);
      return { ok: route === want && (await this.page.title()) === `${title} | Raven.Studio`, hash, title: await this.page.title() };
    };
    let seen = await shown();
    try {
      await this.until(`Studio page "${title}"`, 30, async () => (seen = await shown()).ok);
      await this.page.waitForTimeout(SETTLE_MS);
      // Leaving a task opened for editing, Studio asks about unsaved changes after the hash has changed; the tour edits nothing.
      // The control has no button role, so only its text finds it.
      const discard = this.page.getByText('Discard changes', { exact: true });
      if (await discard.isVisible()) {
        await discard.click();
        await this.page.waitForTimeout(SETTLE_MS);
      }
    } catch {}
    if (!(seen = await shown()).ok) throw new Error(`Studio page "${title}" (#${want}) did not open: it shows "${seen.title}" at ${seen.hash}`);
    await this.dismissUsageDialog();
  }

  // The dialog covers the page and arrives a few seconds after the first Studio page loads. Its "No, thank you" control is an anchor
  // without a link or button role, so only its text finds it.
  private async dismissUsageDialog() {
    const no = this.page.getByText('No, thank you');
    if (this.askedAboutUsage) return (await no.isVisible()) && no.click();
    this.askedAboutUsage = true;
    await no.click({ timeout: USAGE_DIALOG_MS }).catch(() => {});
  }

  // The task summary clips the prompt to one line. The prompt editor in full screen draws all of it once Studio is told that the window changed.
  async studioPrompt() {
    await this.click(this.page.getByText('Prompt & schema').locator('..').getByText('Edit'));
    await this.click(this.page.getByTitle('Full screen').first());
    await this.until('the prompt editor in full screen', 20, () => this.page.evaluate(() => !!document.fullscreenElement));
    await this.page.waitForTimeout(500);
    await this.page.evaluate(() => window.dispatchEvent(new Event('resize')));
  }

  leaveFullScreen() {
    return this.page.evaluate(() => document.exitFullscreen());
  }

  // Opens the script or sample object behind a Show button and scrolls its editor clear of the bottom bar and the caption.
  async studioEditor(show: Locator) {
    const editors = this.page.locator('.ace_editor:visible');
    const opened = await editors.count();
    await this.click(show);
    await this.until('the editor behind the Show button', 20, async () => (await editors.count()) > opened);
    // The editor opens with an animation, and its place is final only after it.
    await this.page.waitForTimeout(500);
    await this.show(editors.last());
  }

  // Opens the prompt step of a GenAI task and expands one of its query tools, which shows the tool's query.
  async studioQueryTool(name: string) {
    await this.click(this.page.getByText('Prompt & schema').locator('..').getByText('Edit'));
    await this.studioEditor(this.page.getByRole('heading', { name }).locator('xpath=../..').getByRole('button').last());
  }

  // The document editor draws only the lines in view: fold the document to list its fields, then unfold the metadata at the end.
  async studioFields() {
    await this.click(this.page.getByRole('button', { name: 'Collapse document' }));
    await this.page.locator('.ace_fold').last().click({ force: true });
  }

  // Polls until the text is drawn in view on the Studio page.
  async studioShows(text: string) {
    await this.until(`the text ${text} on the Studio page`, 20, async () => {
      if (await this.page.evaluate(drawn, text)) return true;
      await this.page.evaluate(reveal, text);
      return this.page.evaluate(drawn, text);
    });
  }
}
