// The guided tour: plays the whole story in a browser, from the customer's photo to the adjuster's ruling, with RavenDB Studio after each feature.
// It fails with a message when RavenDB does not produce an expected state, so it also serves as the end-to-end test.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
// The demo data the presenter page loads; the tour reports the live claim and plays the adjuster on three demo claims.
import demo from '../../frontend/src/lib/demo.json' with { type: 'json' };
import { parseOptions } from './options.ts';
import { Stage } from './stage.ts';

interface Row {
  id: string;
  holder: string;
  status: string;
  ruling: string | null;
}
interface Detail {
  status: string;
  assessments: Record<string, unknown>;
  decision: { Severity: string; Parts: { Part: string; Keep: boolean }[] } | null;
  check: { Ruling: string | null; Applies: boolean } | null;
}

const TASKS = ['assessor-adjuster', 'assessor-estimator', 'assessor-inspector', 'judge', 'ruling-search', 'ruling-check'];
const LANGUAGES: Record<string, string> = { csharp: 'C#', python: 'Python', typescript: 'TypeScript' };
const PROVIDERS: Record<string, string> = { openai: 'an OpenAI-compatible server', azure: 'Azure OpenAI', ollama: 'Ollama', google: 'Google' };
const slug = (id: string) => id.split('/')[1];
const rulingNo = (id: string) => `Ruling ${slug(id).split('-')[0]}`;
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

// The paragraph of a backend's source that starts at a comment: every line up to a blank line or the end of the enclosing block.
// The backends share their comments, so one comment finds the same code in every language.
function snippet(backend: string, comment: string) {
  const root = fileURLToPath(new URL(`../../${backend}/`, import.meta.url));
  for (const file of readdirSync(root, { recursive: true }) as string[]) {
    if (!/\.(cs|py|ts)$/.test(file) || /node_modules|\bbin\b|\bobj\b|\.d\.ts$/.test(file)) continue;
    const lines = readFileSync(join(root, file), 'utf8').split(/\r?\n/);
    const start = lines.findIndex((l) => l.includes(comment));
    if (start < 0) continue;
    const indent = lines[start].search(/\S/);
    const end = lines.findIndex((l, i) => i > start && (!l.trim() || l.search(/\S/) < indent));
    return { file: `${backend}/${file.split(sep).join('/')}`, code: lines.slice(start, end < 0 ? undefined : end).map((l) => l.slice(indent)).join('\n') };
  }
  throw new Error(`no ${backend} source has the comment "${comment}"`);
}

const options = parseOptions();
if (options.video && spawnSync('ffmpeg', ['-version']).error) {
  console.error('--video needs ffmpeg on the PATH: it cuts the waits for the models out of the video.');
  process.exit(1);
}
// A visible run fills the screen; a headless run or a video is full HD.
const viewport = options.headless || options.video ? { width: 1920, height: 1080 } : null;
// The window size also bounds an element in full screen, such as Studio's prompt editor.
const args = viewport ? [`--window-size=${viewport.width},${viewport.height}`] : ['--start-maximized'];
const browser = await chromium.launch({ headless: options.headless, args });
const context = await browser.newContext({ viewport, recordVideo: options.video ? { dir: options.video, size: viewport! } : undefined });
const stage = new Stage(await context.newPage(), options);
const { page } = stage;
const get = async <T>(path: string) => (await (await page.request.get(options.frontend + path)).json()) as T;
const detail = (id: string) => get<Detail>(`/api/claims/${slug(id)}`);

// The adjuster's form on an open claim: the severity, the parts when given, and a note.
async function review(severity: string, note: string, parts?: string[]) {
  await stage.click(page.getByRole('radio', { name: `${capital(severity)} damage` }));
  if (parts)
    for (const box of await page.getByRole('group', { name: 'Damaged parts' }).getByRole('checkbox').all())
      await box.setChecked(parts.includes((await box.evaluate((e) => (e as HTMLInputElement).value)) as string));
  await stage.type(page.getByLabel('Note for the file'), note);
}

async function dispatch(button: string) {
  await stage.click(page.getByRole('button', { name: button }));
  await stage.until('the dispatched claim', 30, () => page.getByRole('status').filter({ hasText: /^Claim dispatched/ }).isVisible());
  await stage.show(page.getByRole('heading', { name: 'An adjuster verified it' }));
}

async function tour() {
  const info = await get<{ ready: boolean; database: string; backend: string }>('/api/info');
  if (!info.ready)
    throw new Error("RavenDB is not set up: the setup step's log in the Aspire dashboard says why; fix the cause and restart setup there");
  options.database ??= info.database;
  const rows = await get<Row[]>('/api/claims');
  if (rows.some((r) => r.status === 'Assessing'))
    throw new Error(`the desk is not ready: on ${options.frontend}/presenter load the demo claims and wait until no claim is being assessed`);
  // The story plays the adjuster on three demo claims, each in the state the models usually give it.
  const story = [
    { holder: demo.revise.holder, status: 'FastTracked', state: 'on the fast track' },
    { holder: demo.ruling.holder, status: 'CloserLook', state: 'to need a closer look' },
    { holder: demo.dispute.holder, status: 'CloserLook', state: 'to need a closer look' }
  ].map((s) => ({ ...s, row: rows.find((r) => r.holder === s.holder) }));
  const off = story.filter((s) => s.row?.status !== s.status);
  if (off.length)
    throw new Error(`the story needs ${off.map((s) => `${s.holder}'s claim ${s.state}`).join(' and ')}: on ${options.frontend}/presenter start over and load the demo claims again`);
  const [revised, source, disputed] = story.map((s) => s.row!);
  const language = LANGUAGES[info.backend] ?? info.backend;
  const code = async (comment: string, text: string) => {
    const { file, code } = snippet(info.backend, comment);
    await stage.code(file, code);
    await stage.say(text);
  };

  const { OngoingTasks } = (await (await fetch(`${options.studio}/databases/${options.database}/tasks`)).json()) as { OngoingTasks: { TaskId: number; TaskName: string }[] };
  const taskId = (name: string) => {
    const task = OngoingTasks.find((t) => t.TaskName === name);
    if (!task) throw new Error(`the task ${name} is missing in RavenDB`);
    return String(task.TaskId);
  };
  const studioTask = (name: string) => stage.studio('databases/tasks/editGenAiTask', 'GenAI Task', { taskId: taskId(name) });
  // The Show button of a script on a GenAI task's summary.
  const script = (label: string) => page.getByText(label, { exact: true }).locator('..').getByText('Show');

  // The start command, from a recorded run.
  if (options.startup) {
    const log = readFileSync(options.startup, 'utf8');
    // A setting on the recorded command line, as an argument (--Parameters:model-name x) or an environment variable (Parameters__model-name=x).
    const setting = (name: string) => log.split(/\r?\n/)[0].match(new RegExp(`(?:^|\\s)(?:--)?${name.replace(':', '(?::|__)')}(?:=|\\s+)(\\S+)`))?.[1];
    const recorded = setting('Backend') ?? 'typescript';
    if (recorded !== info.backend) throw new Error(`${options.startup} starts the ${recorded} backend, but the app runs the ${info.backend} backend`);
    await stage.console(log);
    await stage.say(
      `This is a sample application, and one command starts it. The command picks the language of the backend: ${language} here. The same backend exists in C#, Python and TypeScript.`
    );
    await stage.say(`It also names the AI provider, ${PROVIDERS[setting('Parameters:model-provider') ?? 'openai']} here, and the model, ${setting('Parameters:model-name')}. RavenDB calls the model itself; the backend never does.`);
    await stage.say(`Aspire started RavenDB and created the Claims database. A setup step in ${language} created the AI tasks inside it, and only then did the backend and the web app start.`);
    await stage.open('/presenter');
    await stage.say('Before the meeting, the presenter page loaded the demo claims, and RavenDB assessed them.');
  }

  // The claims desk, before anything happens.
  await stage.open('/');
  await stage.say(
    'This is the claims desk of Northwind Insurance, a motor insurer. Customers send one photo of the damage. AI running inside RavenDB prepares an assessment within a minute, and an adjuster verifies it before the claim is dispatched.'
  );
  await stage.show(page.getByRole('region', { name: 'Claims by status' }));
  const fast = rows.filter((r) => r.status === 'FastTracked').length;
  await stage.say(`${fast} of ${rows.length} claims are on the fast track: an adjuster can verify them at a glance. The others need a closer look, with the reason in plain words.`);

  // A customer reports a claim.
  await stage.open('/claim');
  await stage.say('Now a customer reports a new claim from their phone: one photo and a few words.');
  const photo = await (await page.request.get(`${options.frontend}/demo/${demo.live.photo}`)).body();
  await page.getByLabel('Photo of the damage').setInputFiles({ name: demo.live.photo, mimeType: 'image/jpeg', buffer: photo });
  await stage.type(page.getByLabel('Your name'), demo.live.holder);
  await stage.type(page.getByLabel('Policy number'), demo.live.policy);
  await stage.type(page.getByLabel('Vehicle'), demo.live.vehicle);
  await stage.type(page.getByLabel('What happened?'), demo.live.statement);
  await stage.click(page.getByRole('button', { name: 'Send claim' }));
  await stage.until('the status page of the new claim', 30, async () => /\/claim\/\d+$/.test(page.url()));
  const live = `claims/${page.url().split('/').pop()}`;
  await stage.say('The app saved one document with the photo attached. That is all the app does: RavenDB takes it from here.');
  await code('An identity gives claims', `This is the ${language} code behind it: one session stores the claim and the photo as its attachment, and saves both at once.`);

  // The same claim at the insurer, while the AI tasks in RavenDB answer one by one.
  await stage.open(`/${live}`);
  await stage.show(page.getByRole('heading', { name: 'Three assessors looked at the photo' }));
  await stage.say('At the insurer, the claim file fills in as each AI task in RavenDB answers. Three assessors look at the photo, each from another trade, and each can run on a different model.');
  await stage.until(`the three assessments of ${live}`, options.timeout, async () => Object.keys((await detail(live)).assessments).length === 3);
  await stage.show(page.getByRole('heading', { name: 'The automated assessment' }));
  await stage.say('With all three in, a judge model weighs their answers against the photo into the automated assessment, while another task looks for an earlier adjuster ruling.');
  await stage.until(`the automated assessment of ${live}`, options.timeout, async () => (await detail(live)).status !== 'Assessing');
  await stage.show(page.getByRole('heading', { name: 'The claim was routed' }));
  await stage.say("An index in RavenDB routes the claim from the automated assessment and the routing rules. The customer's own words never reached a model.");

  // How RavenDB did it: the document, the tasks that wrote it, and the index that routed it.
  await stage.studio('databases/edit', 'Edit Document', { collection: 'Claims', id: live });
  await stage.studioFields();
  for (const field of ['"Assessments"', '"Decision"']) await stage.studioShows(field);
  await stage.say('The same claim in RavenDB Studio is one document. Each assessor wrote its answer under Assessments, and the judge wrote the automated assessment under Decision.');

  await stage.studio('databases/tasks/ongoingTasks', 'Ongoing Tasks');
  for (const name of TASKS) await stage.studioShows(name);
  await stage.say('Each step is a GenAI task running inside the database. RavenDB runs it for every new or changed claim, and calls the model only when what the model would see has changed.');

  await studioTask(TASKS[0]);
  await stage.studioEditor(script('Context generation script'));
  await stage.say('A GenAI task is built from three parts. First a script that picks what the model sees: for an assessor, the photo attached to the claim, and nothing else.');
  await stage.studioPrompt();
  await stage.say('Then the prompt, which gives the assessor its trade, with a sample of the JSON answer it must return. Last, an update script writes the answer into the claim.');
  await stage.leaveFullScreen();
  await code(
    'Every GenAI task has its own connection string',
    `The setup step defines each task once. In ${language} it is one configuration: the collection to watch, the context script, the prompt, the sample answer and the update script.`
  );

  await studioTask('judge');
  await stage.studioEditor(script('Context generation script'));
  await stage.studioShows('assessors.some');
  await stage.say("The judge is the same kind of task. Its script returns nothing until all three assessments exist, so RavenDB starts the judge only then. The judge never sees an adjuster's ruling.");
  await stage.studioEditor(script('Update script'));
  await stage.say('Its update script writes the automated assessment, and keeps only the parts that most assessors named.');

  await stage.studio('databases/indexes/edit/Claims%2FDesk', 'Edit Index');
  await stage.studioShows('settings/routing');
  await stage.say("The routing is a static index over the claims. It loads the routing rules from a document and computes each claim's status and reason. Change the rules, and every claim is routed again.");

  // An adjuster verifies the live claim.
  await stage.open(`/${live}`);
  await stage.show(page.getByRole('heading', { name: 'Verify and dispatch' }));
  await stage.say('Back in the app, the automated assessment is only a proposal. The adjuster checks it against the photo and dispatches the claim.');
  await dispatch('Dispatch claim');
  await stage.open(`/claim/${slug(live)}`);
  await stage.say('Minutes after sending the photo, the customer sees the claim dispatched: assessed by AI, verified by an adjuster.');

  await stage.studio('databases/edit', 'Edit Document', { collection: 'Claims', id: live });
  await stage.studioFields();
  await stage.studioShows('"Review"');
  await stage.say("In RavenDB, the adjuster's review now sits in the claim document, next to the automated assessment.");

  // An adjuster corrects a claim on the fast track.
  const proposal = (await detail(revised.id)).decision!;
  await stage.open('/');
  await stage.show(page.locator(`a[href="/claims/${slug(revised.id)}"]`));
  await stage.say(
    `On the fast track, the adjuster still decides. The automated assessment rated ${revised.holder}'s car ${proposal.Severity} damage: ${proposal.Parts.filter((p) => p.Keep).map((p) => p.Part).join(', ')}.`
  );
  await stage.open(`/claims/${slug(revised.id)}`);
  await stage.pause(2000);
  await review(demo.revise.severity, demo.revise.note, demo.revise.parts);
  await stage.say(`In the photo, only the corner of the bumper is pulled loose. The adjuster corrects it to ${demo.revise.severity} damage, ${demo.revise.parts.join(', ')} only.`);
  await dispatch('Dispatch claim');
  await stage.say('The claim file keeps both: what the models proposed and what the adjuster decided.');

  // An adjuster revises a claim that needs a closer look and writes a ruling.
  await stage.open('/');
  await stage.show(page.locator(`a[href="/claims/${slug(source.id)}"]`));
  await stage.say(`Some claims need a closer look. The automated assessment rated ${source.holder}'s car severe.`);
  await stage.open(`/claims/${slug(source.id)}`);
  await review(demo.ruling.severity, demo.ruling.note, demo.ruling.parts);
  await stage.say(`The adjuster disagrees: the front end is crushed, but the cabin is intact. They revise it to ${demo.ruling.severity} damage.`);
  await stage.click(page.getByRole('checkbox', { name: 'Apply this outcome to similar claims' }));
  await stage.type(page.getByLabel('When does it apply?'), demo.ruling.condition);
  await stage.say('The adjuster also writes down when the same outcome applies to other claims, in plain words.');
  await dispatch('Dispatch and save ruling');
  const ruling = (await get<{ id: string }[]>('/api/rulings'))[0]?.id;
  if (!ruling) throw new Error('the ruling is not in the rulings list after it was saved');
  await code(
    'The patch carries the change vector',
    `In ${language}, saving the review is one session: the ruling as a new document, and a patch of the claim that carries the change vector the adjuster saw. If the claim changed meanwhile, nothing is saved.`
  );

  // How RavenDB keeps and applies the ruling.
  await stage.studio('databases/edit', 'Edit Document', { collection: 'Rulings', id: ruling });
  await stage.studioShows('"Condition"');
  await stage.say('In RavenDB, the ruling is a document of its own: the condition, the outcome and the claim it came from. Nothing edits a ruling later; a new ruling is a new document.');

  await stage.studio('databases/tasks/editEmbeddingsGenerationTask', 'Embeddings Generation Task', { taskId: taskId('ruling-embeddings') });
  await stage.studioShows('PlainTextSplit');
  await stage.say('An embeddings task turns the condition of every ruling into a vector, so a ruling can be found by what it means.');

  await studioTask('ruling-search');
  await stage.studioQueryTool('find_ruling');
  await stage.studioShows('vector.search');
  await stage.say('The ruling search is a GenAI task with a query tool. RavenDB runs this vector search with the damage the assessors described, and hands the model the closest ruling. Only that one is checked.');

  await studioTask('ruling-check');
  await stage.studioQueryTool('read_ruling');
  await stage.studioShows('Condition');
  await stage.say(
    'The ruling check is a separate task. It reads only the condition and sees the photo, never the outcome or the automated assessment, and decides each statement. Its update script applies the ruling only when every statement holds, with the outcome the adjuster chose.'
  );

  // Every claim that needs a closer look and has no ruling yet is checked against the new one.
  await stage.open('/rulings');
  await stage.say(
    'Saving the ruling ran a patch by query: every claim that needs a closer look and has no ruling yet searches the rulings again. Claims on the fast track, dispatched claims and claims that a ruling already applies to keep what they have.'
  );
  const waiting = rows.filter((r) => r.status === 'CloserLook' && !r.ruling && r.id !== source.id);
  const checked = await stage.until('the check of every claim that needs a closer look against the new ruling', options.timeout, async () => {
    const details = await Promise.all(waiting.map(async (r) => ({ row: r, detail: await detail(r.id) })));
    return details.every((d) => d.detail.check?.Ruling === ruling) && details;
  });
  const released = checked.filter((c) => c.detail.check!.Applies);
  const kept = checked.filter((c) => !c.detail.check!.Applies);
  if (!released.some((c) => c.row.id === disputed.id)) throw new Error(`${rulingNo(ruling)} did not apply to ${disputed.holder}'s claim, so the story cannot show two proposals that disagree`);
  await stage.open('/rulings');
  await stage.say(`It moved ${released.length} of the ${waiting.length} claims that needed a closer look to the fast track.`);

  // Two proposals disagree, and the adjuster decides which one is right.
  await stage.open('/');
  await stage.show(page.locator(`a[href="/claims/${slug(disputed.id)}"]`));
  await stage.say(`On the desk they now read: ready to verify, ${rulingNo(ruling)} applies. The adjuster decided once, and similar claims get the same proposal.`);
  await stage.open(`/claims/${slug(disputed.id)}`);
  await stage.show(page.getByText('Two proposals disagree'));
  await stage.say(`Here two proposals disagree: the automated assessment says severe damage, ${rulingNo(ruling)} says ${demo.ruling.severity}.`);
  await stage.show(page.getByRole('heading', { name: 'Earlier adjuster rulings were checked' }));
  await stage.say('The check found every statement of the ruling true in this photo, and wrote down what it saw for each one.');
  await stage.say('But the adjuster knows something the ruling does not say: on a 1992 car, a new front end costs more than the car is worth.');
  await review(demo.dispute.severity, demo.dispute.note);
  await stage.say('So the adjuster takes the automated assessment over the ruling, and dispatches the claim as a possible total loss.');
  await dispatch('Dispatch claim');

  await stage.studio('databases/edit', 'Edit Document', { collection: 'Claims', id: disputed.id });
  await stage.studioFields();
  for (const field of ['"Decision"', '"Check"', '"Review"']) await stage.studioShows(field);
  await stage.say(
    "In the claim document, both proposals stay side by side: the judge's under Decision, the ruling's under Check. The desk index proposes the ruling when it applies, and the adjuster's review decides."
  );

  if (kept.length) {
    await stage.open(`/claims/${slug(kept[0].row.id)}`);
    await stage.show(page.getByRole('heading', { name: 'Earlier adjuster rulings were checked' }));
    await stage.say('Here one statement is not true, so the ruling does not apply, and the claim still needs a closer look.');
  }

  await stage.open('/how');
  await stage.say(
    'The models propose and the adjusters decide. Everything you saw ran inside RavenDB: AI tasks, an embeddings task, vector search and an index. The application only saves documents and runs queries.'
  );
}

try {
  await tour();
  console.log('The tour passed.');
} catch (e) {
  console.error(`The tour failed: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  // Closing the context writes the video.
  await context.close();
  await browser.close();
  if (options.video) await stage.saveVideo();
}
