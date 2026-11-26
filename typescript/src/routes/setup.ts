import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  AddEmbeddingsGenerationOperation,
  AddGenAiOperation,
  AiConnectionString,
  AzureOpenAiSettings,
  EmbeddedSettings,
  EmbeddingsGenerationConfiguration,
  GenAiConfiguration,
  GenAiTransformation,
  GetConnectionStringsOperation,
  GetIndexOperation,
  GetOngoingTaskInfoOperation,
  GoogleSettings,
  IDocumentStore,
  OllamaSettings,
  OngoingTaskType,
  OpenAiSettings,
  PutConnectionStringOperation,
  StartingPointChangeVector,
} from "ravendb";
import { Claims_Desk } from "../indexes";
import { Settings } from "../models";
import * as tasks from "../tasks";

type Item = { kind: string; name: string; status: "created" | "found" };

// Setup puts the demo's parts into RavenDB: the routing settings, a connection string per task, the embeddings task,
// the GenAI tasks and the desk index. It creates what is missing and reports the rest as found, so it is safe to run again.
export function createSetupRouter(store: IDocumentStore) {
  const router = new Hono();
  const send = store.maintenance.send.bind(store.maintenance);

  router.post("/api/setup", async (c) => {
    const genAi = genAiTasks();
    const embeddings = new AiConnectionString();
    embeddings.name = embeddings.identifier = "embeddings";
    embeddings.modelType = "TextEmbeddings";
    embeddings.embeddedSettings = new EmbeddedSettings();

    // The connection strings are built before anything is created, so a missing variable changes nothing.
    let connections: AiConnectionString[];
    try {
      connections = [...genAi.map((task) => chatConnection(task.connectionStringName)), embeddings];
    } catch (e) {
      if (e instanceof HTTPException) return c.json({ error: e.message }, e.status);
      throw e;
    }

    await putDefaultSettings(store);

    const items: Item[] = [];
    const existing = (await send(new GetConnectionStringsOperation())).aiConnectionStrings ?? {};
    for (const connection of connections)
      items.push(await ensure("connection string", connection.name, connection.name in existing, () => send(new PutConnectionStringOperation(connection))));

    const taskExists = async (name: string, type: OngoingTaskType) => (await send(new GetOngoingTaskInfoOperation(name, type))) != null;

    const rulings = rulingEmbeddings(embeddings.name);
    items.push(await ensure("embeddings task", tasks.EMBEDDINGS_TASK, await taskExists(tasks.EMBEDDINGS_TASK, "EmbeddingsGeneration"), () => send(new AddEmbeddingsGenerationOperation(rulings))));

    // GenAI tasks start at the beginning of time, so claims added before setup are processed too.
    for (const task of genAi)
      items.push(await ensure("GenAI task", task.name!, await taskExists(task.name!, "GenAi"), () => send(new AddGenAiOperation(task, StartingPointChangeVector.BeginningOfTime))));

    // Deploying an unchanged index does nothing. A changed one replaces the old index once it has indexed every claim.
    const desk = new Claims_Desk();
    const deployed = (await send(new GetIndexOperation(desk.getIndexName()))) != null;
    await store.executeIndex(desk);
    items.push({ kind: "index", name: desk.getIndexName(), status: deployed ? "found" : "created" });

    return c.json({ items });
  });

  return router;
}

async function ensure(kind: string, name: string, exists: boolean, create: () => Promise<unknown>): Promise<Item> {
  if (!exists) await create();
  return { kind, name, status: exists ? "found" : "created" };
}

// Three assessors, the judge, the ruling search and the ruling check. The scripts and prompts are in tasks.
function genAiTasks() {
  const assessors = Object.entries(tasks.ASSESSORS).map(([name, prompt]) =>
    genAiTask(`assessor-${name}`, prompt, tasks.ASSESSOR_SHAPE, tasks.ASSESSOR_CONTEXT, tasks.assessorUpdate(name)));
  const judge = genAiTask("judge", tasks.JUDGE_PROMPT, tasks.JUDGE_SHAPE, tasks.JUDGE_CONTEXT, tasks.JUDGE_UPDATE);
  const search = genAiTask("ruling-search", tasks.SEARCH_PROMPT, tasks.SEARCH_SHAPE, tasks.SEARCH_CONTEXT, tasks.SEARCH_UPDATE);
  search.queries = [initialQuery("find_ruling", "Finds the adjuster ruling closest to the damage that the assessors reported.", tasks.SEARCH_QUERY)];
  const check = genAiTask("ruling-check", tasks.CHECK_PROMPT, tasks.CHECK_SHAPE, tasks.CHECK_CONTEXT, tasks.CHECK_UPDATE);
  check.queries = [initialQuery("read_ruling", "Reads the condition of the ruling to check.", tasks.CHECK_QUERY)];
  return [...assessors, judge, search, check];
}

// Every GenAI task has its own connection string, so each one can be pointed at a different model.
function genAiTask(name: string, prompt: string, shape: string, context: string, update: string) {
  const config = new GenAiConfiguration();
  config.name = name;
  config.identifier = name;
  config.collection = "Claims";
  config.connectionStringName = `${name}-model`;
  config.maxConcurrency = tasks.MAX_CONCURRENCY;
  config.prompt = prompt;
  config.sampleObject = shape;
  config.updateScript = update;
  config.genAiTransformation = new GenAiTransformation();
  config.genAiTransformation.script = context;
  return config;
}

// The query runs before the model answers and its results open the context; the model cannot run it itself.
function initialQuery(name: string, description: string, query: string) {
  return { name, description, query, parametersSampleObject: "{}", options: { allowModelQueries: false, addToInitialContext: true } };
}

// The connection string that points a task at the model, through the provider in MODEL_PROVIDER.
function chatConnection(name: string) {
  const connection = new AiConnectionString();
  connection.name = connection.identifier = name;
  connection.modelType = "Chat";
  switch (process.env.MODEL_PROVIDER) {
    // A local server may take no key, but RavenDB refuses an empty one, so an empty key becomes a placeholder.
    case "openai":
      connection.openAiSettings = new OpenAiSettings(process.env.MODEL_API_KEY || "none", need("MODEL_ENDPOINT"), need("MODEL_NAME"));
      break;
    // Azure calls a deployment by its name, which the model name stands for.
    case "azure":
      connection.azureOpenAiSettings = new AzureOpenAiSettings(need("MODEL_API_KEY"), need("MODEL_ENDPOINT"), need("MODEL_NAME"), need("MODEL_NAME"));
      break;
    case "ollama":
      connection.ollamaSettings = new OllamaSettings(need("MODEL_ENDPOINT"), need("MODEL_NAME"));
      break;
    case "google":
      connection.googleSettings = new GoogleSettings(need("MODEL_NAME"), need("MODEL_API_KEY"));
      break;
    default:
      throw new HTTPException(400, { message: "MODEL_PROVIDER must be openai, azure, ollama or google" });
  }
  return connection;
}

function need(variable: string) {
  const value = process.env[variable];
  if (!value) throw new HTTPException(400, { message: `${variable} is not set` });
  return value;
}

// The embeddings task vectorizes the condition of every ruling with the model built into RavenDB, for the ruling search to query.
function rulingEmbeddings(connection: string) {
  // The client sends the chunk size as written; these are the values RavenDB uses by default.
  const chunking = { chunkingMethod: "PlainTextSplit", maxTokensPerChunk: 512, overlapTokens: 0 } as const;
  const config = new EmbeddingsGenerationConfiguration();
  config.name = config.identifier = tasks.EMBEDDINGS_TASK;
  config.collection = "Rulings";
  config.connectionStringName = connection;
  config.embeddingsPathConfigurations = [{ path: "Condition", chunkingOptions: chunking }];
  config.chunkingOptionsForQuerying = chunking;
  return config;
}

// Written once and not reported: it is data, and the desk index reads it.
async function putDefaultSettings(store: IDocumentStore) {
  const session = store.openSession();
  try {
    session.advanced.useOptimisticConcurrency = true;
    await session.store(new Settings(), "settings/routing");
    await session.saveChanges();
  } catch (e: any) {
    if (e?.name !== "ConcurrencyException") throw e;
  } finally {
    session.dispose();
  }
}
