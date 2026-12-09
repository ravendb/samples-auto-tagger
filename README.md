# RavenDB Claims Desk

[![Build](https://github.com/ravendb/samples-auto-tagger/actions/workflows/build.yml/badge.svg)](https://github.com/ravendb/samples-auto-tagger/actions/workflows/build.yml)

## Overview

A motor insurer's claims desk, Northwind Insurance, built on RavenDB 7.2 AI features. A customer reports damage with one photo. Three AI assessors rate it and a judge model weighs them into the automated assessment, within about a minute. An adjuster verifies every claim, revising the assessment where the photo does not support it, and dispatches it.

The Claims Desk **keeps every model call inside the database**. GenAI tasks, an embeddings task, vector search and an index do the AI work, and RavenDB runs them each time a claim changes. The backend only saves documents and runs queries: there is no orchestration code, no queue and no model SDK in it.

The app shows **a human in the loop whose decisions carry forward**. Claims an adjuster can verify at a glance go on the fast track; the others need a closer look, with a plain reason. A review can carry a ruling, and later claims that match it get the adjuster's outcome as their proposal.

Finally, the same backend exists **in C#, Python and TypeScript**, each built on the RavenDB client for its language, so you can read the sample in the language you use. One command starts RavenDB, the backend you pick and the web app.

![The claims desk: claims that need a closer look, claims on the fast track and dispatched claims](.github/assets/claims-desk.png)

## Features used

The following RavenDB features are used to build the application:

1. [GenAI tasks](https://docs.ravendb.net/7.2/ai-integration/gen-ai-integration/overview) - the three assessors, the judge, the ruling search and the ruling check. Each has a context script, a prompt, the shape of the answer and an update script that writes the answer onto the claim
1. [Attachments](https://docs.ravendb.net/7.2/document-extensions/attachments/overview) - the photo is stored with its claim, and the GenAI tasks [send it to the model](https://docs.ravendb.net/7.2/ai-integration/gen-ai-integration/process-attachments/processing-attachments_api)
1. [Embeddings generation](https://docs.ravendb.net/7.2/ai-integration/generating-embeddings/overview) - turns the condition of every ruling into a vector, with the [model built into RavenDB](https://docs.ravendb.net/7.2/ai-integration/connection-strings/embedded)
1. [Vector search](https://docs.ravendb.net/7.2/ai-integration/vector-search/overview) - finds the ruling closest to a claim's assessments, in a query that runs before the ruling search's model answers
1. [AI connection strings](https://docs.ravendb.net/7.2/ai-integration/connection-strings/overview) - one per task, so one assessor's model can change without touching the others
1. [Map index](https://docs.ravendb.net/7.2/indexes/map-indexes) with [related documents](https://docs.ravendb.net/7.2/indexes/indexing-related-documents) - `Claims/Desk` routes every claim from what the tasks wrote onto it and the routing rules in `settings/routing`
1. [Faceted search](https://docs.ravendb.net/7.2/indexes/querying/faceted-search) - counts the claims by status and by severity in one query
1. [Patching](https://docs.ravendb.net/7.2/documents/patching-documents/overview) - the review is a patch guarded by the claim's change vector ([optimistic concurrency](https://docs.ravendb.net/7.2/client-api/session/configuration/how-to-enable-optimistic-concurrency)), and a [patch by query](https://docs.ravendb.net/7.2/documents/patching-documents/patch-multiple-documents/client-api) makes the waiting claims search the rulings again

## Technologies

The following technologies were used to build this application:

1. [RavenDB 7.2](https://ravendb.net) - document database with AI integration
1. [Aspire 13](https://aspire.dev) - starts RavenDB, creates the Claims database, runs setup, then starts the backend and the web app
1. [.NET 10](https://dotnet.microsoft.com/en-us/download/dotnet/10.0) / ASP.NET Core minimal API - the C# backend
1. [Python 3.13](https://www.python.org/downloads/) / [FastAPI](https://fastapi.tiangolo.com) / [uv](https://docs.astral.sh/uv/) - the Python backend
1. [Node.js 24](https://nodejs.org/en/download) / TypeScript / [Hono](https://hono.dev) - the TypeScript backend
1. [SvelteKit](https://svelte.dev/docs/kit) with Svelte 5 - the web app
1. [Playwright](https://playwright.dev) - the guided tour
1. [Docker](https://www.docker.com/products/docker-desktop/) - runs RavenDB in a container

## Run locally

### Prerequisites

1. [Docker Desktop](https://www.docker.com/products/docker-desktop/). On Windows, start it first: it runs RavenDB as a Linux container
1. [.NET 10 SDK](https://dotnet.microsoft.com/en-us/download/dotnet/10.0)
1. [Node.js 24](https://nodejs.org/en/download)
1. [Aspire CLI](https://aspire.dev/get-started/install-cli/), optional: `dotnet run --project AppHost` does the same without it
1. [Python 3.13](https://www.python.org/downloads/) and [uv](https://docs.astral.sh/uv/), only for the Python backend
1. A RavenDB license. The AI features need it, and a free [developer license](https://ravendb.net/license/request/dev) works

### Run

The stack is an [Aspire](https://aspire.dev) app: the AppHost starts RavenDB in a container and runs setup, the backend and the web app on this machine. The commands here work the same in bash and PowerShell.

1. Save your RavenDB license as `license.json` at the root of the repository, where git ignores it. A license file elsewhere is named with `--LicenseFile`: `aspire run -- --LicenseFile ../license.json`.
1. Run `aspire run`, or `dotnet run --project AppHost` without the Aspire CLI. The dashboard opens.
1. With a hosted model, the default OpenAI one included, the dashboard asks for its key. A local model needs none.
1. Aspire creates the Claims database, setup fills it, and then the backend starts and the app opens at http://localhost:3000.

| Service | URL |
|---|---|
| App | http://localhost:3000 (open it at another address and set `ORIGIN` to that address, or uploads are refused) |
| RavenDB Studio | http://localhost:9360 |

A model server must not listen on a port the stack publishes: 3000, 9360 and 41360. The backend takes a free port, which the dashboard shows.

The stack starts in order, and each part waits for the one before it:

```
ravendb  →  claims  →  setup  →  backend  →  frontend
```

`claims` is the Claims database, which Aspire creates. `setup` and the backend get it as the `claims` connection string. Setup creates the routing rules, the connection strings to the model, the embeddings task, the AI tasks and the claims desk index, then exits; the backend starts only once setup has finished cleanly. Setup runs in the language of the backend you pick, from that backend's code, and it is the only part that gets the model settings.

Every run starts with an empty RavenDB, as in the other RavenDB samples: nothing is kept on disk, so stopping the app deletes everything in the database, including the claims, the rulings and any change to the routing rules or the tasks. The next run creates the database and sets it up again. Setup creates only what is missing, so it is safe to run again: restart `setup` in the dashboard, or run `aspire resource setup restart`. When it fails, its log in the dashboard says why, and the backend does not start: fix the cause and run the app again, or restart `setup` and then start the backend. If the claims desk index goes missing, every page of the app leads to the presenter page, and a query on the claims desk through the API fails with `IndexDoesNotExistException` for `Claims/Desk`.

The AI tasks call the model through the provider you set, and setup hands it to RavenDB on every run. To switch to another model, stop the app and run it again with the new model. To change one assessor's model while the app runs, edit its connection string in Studio: each task has its own, and only that task changes.

### Configure the model

| Parameter | Default | Meaning |
|---|---|---|
| `ravendb-license` | read from `license.json` | The license as JSON on one line. The dashboard asks for it only when there is no license file, and keeps it in your user secrets |
| `model-api-key` | empty for a local server | The key for the model. The dashboard asks for it when the model is hosted: the provider is `azure` or `google`, or the endpoint is not on this machine. RavenDB refuses an empty key, so setup gives a local server a placeholder |
| `model-provider` | `openai` | The AI provider RavenDB calls. `openai` also covers any OpenAI-compatible server. The others are `azure`, where `model-name` is the name of the deployment, `ollama` and `google`. These are the providers a RavenDB 7.2 GenAI task can call |
| `model-endpoint` | `https://api.openai.com/v1` | The base URL of the model server. A server on this machine is reached as `host.docker.internal`, for example `http://host.docker.internal:8081/v1`. Google has one endpoint, which RavenDB knows |
| `model-name` | `gpt-4o-mini` | A model that accepts images |

The dashboard asks for the key of a hosted model. The other three have the defaults above. Change them for one run with arguments after `--`, or keep them in your user secrets. Never put a key on a command line.

```bash
aspire run -- --Parameters:model-endpoint http://host.docker.internal:8081/v1 --Parameters:model-name qwen3-vl-30b
dotnet user-secrets --project AppHost set Parameters:model-name qwen3-vl-30b
```

### Choose the backend

`Backend` picks the language of the backend and of setup: `csharp`, `python` or `typescript`, the default. Only that backend runs, and the app talks to it. It is set the same way:

```bash
aspire run -- --Backend csharp
dotnet user-secrets --project AppHost set Backend csharp
```

## Demo

Open `/presenter` before the meeting: check that RavenDB is set up, then load the demo claims. RavenDB assesses them in a few minutes, in batches, so the desk fills in waves. Stopping the app deletes them, so load them in the run you present from. The presenter page also holds the routing rules and links to each part in Studio. `/how` explains the steps to a technical audience.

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

## How it works

![A claim: the photo, the proposal of an adjuster's ruling and the three assessors' answers](.github/assets/claim.png)

### How a claim moves

1. The app saves the claim and its photo as one document with an attachment.
2. Three GenAI tasks, the assessors, look at the photo as a claims adjuster, a body shop estimator and a safety inspector. Each writes a severity and the damaged parts into the claim.
3. The judge, a GenAI task, starts when all three exist and writes the automated assessment. Its update script keeps only parts most assessors named and counts the votes.
4. The ruling search, a GenAI task, runs a vector search over the embedded ruling conditions and copies the id of the closest ruling.
5. The ruling check, a GenAI task, sees only the photo and that ruling's condition, splits the condition into its statements word for word, and decides each one. The ruling applies when the statements repeat the whole condition and every one holds.
6. The `Claims/Desk` index puts the claim on the fast track or marks it for a closer look, from the automated assessment, the check and the routing rules in `settings/routing`. Severe damage always needs a closer look.
7. An adjuster verifies the claim, revising it or not, and dispatches it. The review is a patch guarded by the claim's change vector. A ruling saved with it is embedded by the embeddings task, and a patch by query makes every claim that needs a closer look, and that no ruling applies to yet, search the rulings again. Rulings are never edited, and a ruling that applies to a claim is never replaced by a later one.

![An adjuster ruling with the claims it put on the fast track](.github/assets/rulings.png)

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

The scripts and prompts are in `csharp/ClaimsDesk.Model/Tasks.cs`, `python/app/tasks.py` and `typescript/src/tasks.ts`, the same in every backend. The comments in the scripts are stored with the tasks, so Studio shows them.

The index is a class in each backend, written the way that client writes indexes: a typed LINQ map in `csharp/ClaimsDesk.Model/Indexes.cs`, a LINQ map as text in `python/app/indexes.py` and a JavaScript map in `typescript/src/indexes.ts`. The three maps compute the same fields. Setup deploys the index and creates the connection strings and tasks: `csharp/ClaimsDesk.Setup/Setup.cs`, `python/app/setup.py` and `typescript/src/setup.ts`.

## API

| Route | Meaning |
|---|---|
| `GET /api/info` | Backend name, database, document count, and `ready` once setup finished |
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
typescript/  TypeScript backend (Hono); setup in src/setup.ts, run as npm run setup
csharp/      C# backend (ASP.NET minimal API) in ClaimsDesk, setup in ClaimsDesk.Setup, and the documents, index and tasks they share in ClaimsDesk.Model
python/      Python backend (FastAPI); setup in app/setup.py, run as python -m app.setup
frontend/    SvelteKit app; demo data in frontend/static/demo
tutorial/    Playwright tour, also the end-to-end test
AppHost/     Aspire app that starts RavenDB, creates the Claims database, and runs setup, one backend and the web app with a model
```

## Community & Support

If you spot a bug, have an idea or a question, please let us know by raising an issue or creating a pull request.

We do use a [Discord server](https://discord.gg/ravendb). If you have any doubts, don't hesitate to reach out!

## Contributing

We encourage you to contribute! Please read our [CONTRIBUTING](CONTRIBUTING.md) for details on our code of conduct and the process for submitting pull requests.

## License

This project is licensed with the [MIT license](LICENSE).

The demo photos in `frontend/static/demo` are not covered by it: they come from Wikimedia Commons under public domain, CC0 or CC BY licenses, and each claim shows its credit.
