# RavenDB Claims Desk

A motor insurer's claims desk, Northwind Insurance, built on RavenDB 7.2 AI features. A customer reports damage with one photo. Three AI assessors rate it and a judge model weighs them into the automated assessment, within about a minute. An adjuster verifies every claim, revising the assessment where the photo does not support it, and dispatches it. Claims an adjuster can verify at a glance go on the fast track; the others need a closer look, with a plain reason. A review can carry a ruling, and later claims that match it get the adjuster's outcome as their proposal.

Every model call runs inside RavenDB: GenAI tasks, an embeddings task, vector search and an index. The backend only saves documents and runs queries. The same backend exists in C#, Python and TypeScript, each built on the RavenDB client for its language.

## Start

You need Docker, the .NET 10 SDK and Node 24. Python 3.13 and [uv](https://docs.astral.sh/uv/) are needed only for the Python backend. On Windows, start Docker Desktop first: it runs RavenDB as a Linux container. The stack is an [Aspire](https://aspire.dev) app: the AppHost starts RavenDB in a container and runs the backend and the web app on this machine. The commands here work the same in bash and PowerShell.

1. Save your RavenDB license as `license.json` at the root of the repository, where git ignores it. A license file elsewhere is named with `--LicenseFile`: `aspire run -- --LicenseFile ../license.json`.
2. Run `aspire run`, or `dotnet run --project AppHost` without the Aspire CLI. The dashboard opens.
3. With a hosted model, the default OpenAI one included, the dashboard asks for its key. A local model needs none.
4. When the backend is healthy it sets up RavenDB by itself, and the app opens at http://localhost:3000.

Setup creates only what is missing, so it runs on every start. When it fails, the backend's log in the dashboard says why; fix the cause and run Set up RavenDB from the backend's commands (`aspire resource backend setup` does the same), or press Set up RavenDB on the presenter page, http://localhost:3000/presenter. Until setup has run, every page of the app leads to the presenter page, and a query on the claims desk through the API fails with `IndexDoesNotExistException` for `Claims/Desk`. Setup creates the AI tasks, the embeddings task and the claims desk index, and the AI tasks call the model through the provider you set. The model applies when RavenDB is set up on a new database. To start over with another model, delete the Claims database in RavenDB Studio and set up again. To change one assessor's model, edit its connection string in Studio: each task has its own, and only that task changes.

The stack needs these values:

- The RavenDB license. The AI features need it, and a free [developer license](https://ravendb.net/license/request/dev) works. It is read from `license.json` or the file named by `LicenseFile`. Without a file, the dashboard asks for `ravendb-license`, the license as JSON on one line, and keeps it in your user secrets.
- `model-api-key`: the key for the model. The dashboard asks for it when the model is hosted: the provider is `azure` or `google`, or the endpoint is not on this machine. For a local server it is optional and empty by default; RavenDB refuses an empty key, so setup gives it a placeholder.
- `model-provider`: the AI provider RavenDB calls, `openai` by default, which also covers any OpenAI-compatible server. The others are `azure`, where `model-name` is the name of the deployment, `ollama` and `google`. These are the providers a RavenDB 7.2 GenAI task can call.
- `model-endpoint`: the base URL of the model server, `https://api.openai.com/v1` by default. A server on this machine is reached as `host.docker.internal`, for example `http://host.docker.internal:8081/v1`. Google has one endpoint, which RavenDB knows.
- `model-name`: a model that accepts images, `gpt-4o-mini` by default.

The dashboard asks for the key of a hosted model. The other three have the defaults above. Change them for one run with arguments after `--`, or keep them in your user secrets. Never put a key on a command line.

```bash
aspire run -- --Parameters:model-endpoint http://host.docker.internal:8081/v1 --Parameters:model-name qwen3-vl-30b
dotnet user-secrets --project AppHost set Parameters:model-name qwen3-vl-30b
```

`Backend` picks the language of the backend: `csharp`, `python` or `typescript`, the default. Only that backend runs, and the app talks to it. It is set the same way:

```bash
aspire run -- --Backend csharp
dotnet user-secrets --project AppHost set Backend csharp
```

| Service | URL |
|---|---|
| App | http://localhost:3000 (open it at another address and set `ORIGIN` to that address, or uploads are refused) |
| RavenDB Studio | http://localhost:9360 |

A model server must not listen on a port the stack publishes: 3000, 9360 and 41360. The backend takes a free port, which the dashboard shows.

## Demo

Open `/presenter` before the meeting: check that RavenDB is set up, then load the demo claims. RavenDB assesses them in a few minutes, in batches, so the desk fills in waves. The presenter page also holds the routing rules and links to each part in Studio. `/how` explains the steps to a technical audience.

The tour in `tutorial/` runs the whole story in a browser with captions, in the app and in Studio. It starts from a prepared desk:

```bash
npm --prefix tutorial install
npm --prefix tutorial run browsers                        # installs Chromium for the tour
npm --prefix tutorial run tour                            # visible browser, slow pace for a live demo
npm --prefix tutorial run tour -- --headless --pace 0.05  # as a test
```

| Option | Default | Meaning |
|---|---|---|
| `--headless` | off | Run without a visible browser |
| `--pace` | `1` | Scales every pause, caption time and typing delay |
| `--frontend` | `http://localhost:3000` | App address |
| `--studio` | `http://localhost:9360` | Studio address that the browser uses |
| `--database` | reported by the backend | Database to open in Studio |
| `--timeout` | `300` | Seconds to wait for each state RavenDB produces |
| `--video` | none | Folder to save a full HD video of the run in, as `tour.mp4`. Waits for the models are cut, with a notice of the time that passed. Needs `ffmpeg` |
| `--startup` | none | A recorded run of the AppHost to replay as a console first; its first line is the command |

The tour reports one claim as a customer and dispatches it, corrects a claim on the fast track, revises a claim with a ruling, and picks between the automated assessment and the ruling where they disagree. It fails with a message that names the state that did not appear. Start over on the presenter page before running it again.

To record a run of the AppHost for `--startup`, name the settings the tour should mention on the command line, and keep the key out of it. In bash:

```bash
cmd="dotnet run --project AppHost -- --Backend csharp --Parameters:model-endpoint http://host.docker.internal:8081/v1 --Parameters:model-name qwen3-vl-30b"
{ echo "$cmd"; eval "$cmd"; } 2>&1 | tee startup.log
```

In PowerShell 7 (Windows PowerShell 5.1 writes the log as UTF-16, which the tour cannot read):

```powershell
$cmd = "dotnet run --project AppHost -- --Backend csharp --Parameters:model-endpoint http://host.docker.internal:8081/v1 --Parameters:model-name qwen3-vl-30b"
& { $cmd; Invoke-Expression $cmd } *>&1 | Tee-Object startup.log
```

The demo photos come from Wikimedia Commons under public domain, CC0 or CC BY licenses. Each claim shows its credit.

## How a claim moves

1. The app saves the claim and its photo as one document with an attachment.
2. Three GenAI tasks, the assessors, look at the photo as a claims adjuster, a body shop estimator and a safety inspector. Each writes a severity and the damaged parts into the claim.
3. The judge, a GenAI task, starts when all three exist and writes the automated assessment. Its update script keeps only parts most assessors named and counts the votes.
4. The ruling search, a GenAI task, runs a vector search over the embedded ruling conditions and copies the id of the closest ruling.
5. The ruling check, a GenAI task, sees only the photo and that ruling's condition, and decides each statement of the condition. The ruling applies when every statement holds.
6. The `Claims/Desk` index puts the claim on the fast track or marks it for a closer look, from the automated assessment, the check and the routing rules in `settings/routing`. Severe damage always needs a closer look.
7. An adjuster verifies the claim, revising it or not, and dispatches it. The review is a patch guarded by the claim's change vector. A ruling saved with it is embedded by the embeddings task, and a patch by query makes every claim that needs a closer look, and that no ruling applies to yet, search the rulings again. Rulings are never edited, and a ruling that applies to a claim is never replaced by a later one.

The customer's statement never reaches a model.

### What each task reads and writes

No task calls another. RavenDB runs every task on a claim each time the claim changes, and a task's context script creates nothing until the fields it reads exist. So the order comes from the data.

| Task | Starts when | The model sees | Writes to the claim |
|---|---|---|---|
| `assessor-adjuster`, `assessor-estimator`, `assessor-inspector` | the claim is saved | the photo | `Assessments.<name>` |
| `judge` | all three assessments exist | the photo and the three assessments | `Decision` |
| `ruling-search` | all three assessments exist, and again when `Recheck` is raised | the ruling that a vector search found closest to the assessments | `Candidate`, or `Check` when no ruling is found |
| `ruling-check` | `Candidate` is set | the photo and the condition of that ruling | `Check` |

`ruling-embeddings`, an embeddings task, turns the condition of every saved ruling into the vector that the search uses.

No task applies a ruling. The `Claims/Desk` index does: when `Check.Applies` is true, the claim takes the severity of the ruling, otherwise the severity in `Decision`. The adjuster's `Review` wins over both.

The scripts and prompts are in `csharp/Tasks.cs`, `python/app/tasks.py` and `typescript/src/tasks.ts`, the same in every backend. The comments in the scripts are stored with the tasks, so Studio shows them.

The index is a class in each backend, written the way that client writes indexes: a typed LINQ map in `csharp/Indexes.cs`, a LINQ map as text in `python/app/indexes.py` and a JavaScript map in `typescript/src/indexes.ts`. The three maps compute the same fields. Setup deploys the index and creates the connection strings and tasks: `csharp/SetupEndpoints.cs`, `python/app/routers/setup.py` and `typescript/src/routes/setup.ts`.

## API

| Route | Meaning |
|---|---|
| `GET /api/info` | Backend name, database, document count, and `ready` once setup finished |
| `POST /api/setup` | Creates or finds each RavenDB item: `{"items": [{"kind", "name", "status"}]}` |
| `POST /api/claims` | Multipart `holder`, `policy`, `vehicle`, `statement`, `photo` (JPEG or PNG up to 10 MiB), optional `credit`: `{"id"}` |
| `GET /api/claims` | The desk rows; `?status=` is one of Assessing, FastTracked, CloserLook, Dispatched |
| `GET /api/claims/{id}` | One claim with assessments, decision, check, review, history and a `token` |
| `GET /api/claims/{id}/photo` | The photo |
| `POST /api/claims/{id}/review` | `{"severity", "parts", "note", "condition", "token"}` verifies and dispatches the claim; a `condition` also saves a ruling. A stale token answers `409` |
| `GET /api/rulings` | Rulings, newest first, with the claims each one put on the fast track and the claims checked against it |
| `GET /api/stats` | Claim counts by status and severity |
| `GET /api/settings`, `PUT /api/settings` | `{"minAgreement", "fastTrackUpTo"}`, the routing rules |
| `POST /api/reset` | Deletes every claim and ruling |

## Structure

```
typescript/  TypeScript backend (Hono)
csharp/      C# backend (ASP.NET minimal API)
python/      Python backend (FastAPI)
frontend/    SvelteKit app; demo data in frontend/static/demo
tutorial/    Playwright tour, also the end-to-end test
AppHost/     Aspire app that starts RavenDB, one backend and the web app with a model
```
