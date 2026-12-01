# The setup step, run as python -m app.setup. Aspire creates the Claims database and passes it here as the "claims" connection string.
# Setup fills the database, then exits; the backend starts only once it exited cleanly.
import os
import sys

from ravendb import GetIndexOperation
from ravendb.documents.operations.ai.add_embeddings_generation_operation import AddEmbeddingsGenerationOperation
from ravendb.documents.operations.ai.add_gen_ai_operation import AddGenAiOperation
from ravendb.documents.operations.ai.agents.ai_agent_configuration import AiAgentToolQuery, AiAgentToolQueryOptions
from ravendb.documents.operations.ai.ai_connection_string import AiConnectionString, AiModelType
from ravendb.documents.operations.ai.azure_open_ai_settings import AzureOpenAiSettings
from ravendb.documents.operations.ai.chunking_options import ChunkingMethod, ChunkingOptions
from ravendb.documents.operations.ai.embedded_settings import EmbeddedSettings
from ravendb.documents.operations.ai.embedding_path_configuration import EmbeddingPathConfiguration
from ravendb.documents.operations.ai.embeddings_generation_configuration import EmbeddingsGenerationConfiguration
from ravendb.documents.operations.ai.gen_ai_configuration import GenAiConfiguration
from ravendb.documents.operations.ai.gen_ai_transformation import GenAiTransformation
from ravendb.documents.operations.ai.google_settings import GoogleAiVersion, GoogleSettings
from ravendb.documents.operations.ai.ollama_settings import OllamaSettings
from ravendb.documents.operations.ai.open_ai_settings import OpenAiSettings
from ravendb.documents.operations.connection_string.get_connection_string_operation import GetConnectionStringsOperation
from ravendb.documents.operations.connection_string.put_connection_string_operation import PutConnectionStringOperation
from ravendb.documents.operations.ongoing_tasks import GetOngoingTaskInfoOperation, OngoingTaskType
from ravendb.documents.starting_point_change_vector import StartingPointChangeVector
from ravendb.exceptions.raven_exceptions import ConcurrencyException

from app import tasks
from app.indexes import Claims_Desk
from app.models import Setting
from app.store import open_store


# A setting the model needs is missing or wrong.
class SetupError(Exception):
    pass


# Setup puts the demo's parts into RavenDB: the routing settings, a connection string per task, the embeddings task,
# the GenAI tasks and the desk index. It creates what is missing and reports the rest as found, so it is safe to run again.
def setup(store):
    send = store.maintenance.send
    genai = gen_ai_tasks()
    embeddings = AiConnectionString("embeddings", "embeddings", embedded_settings=EmbeddedSettings(), model_type=AiModelType.TEXT_EMBEDDINGS)

    # The connection strings are built before anything is created, so a missing variable changes nothing.
    connections = [*(chat_connection(task.connection_string_name) for task in genai), embeddings]

    put_default_settings(store)

    existing = send(GetConnectionStringsOperation()).ai_connection_strings or {}
    items = [
        ensure("connection string", connection.name, connection.name in existing, lambda: send(PutConnectionStringOperation(connection)))
        for connection in connections
    ]

    def task_exists(name, type):
        return send(GetOngoingTaskInfoOperation(name, type)) is not None

    rulings = ruling_embeddings(embeddings.name)
    exists = task_exists(rulings.name, OngoingTaskType.EMBEDDINGS_GENERATION)
    items.append(ensure("embeddings task", rulings.name, exists, lambda: send(AddEmbeddingsGenerationOperation(rulings))))

    # GenAI tasks start at the beginning of time, so claims added before setup are processed too.
    for task in genai:
        add = lambda: send(AddGenAiOperation(task, StartingPointChangeVector.BEGINNING_OF_TIME))
        items.append(ensure("GenAI task", task.name, task_exists(task.name, OngoingTaskType.GEN_AI), add))

    # Deploying an unchanged index does nothing. A changed one replaces the old index once it has indexed every claim.
    desk = Claims_Desk()
    deployed = send(GetIndexOperation(desk.index_name)) is not None
    store.execute_index(desk)
    items.append({"kind": "index", "name": desk.index_name, "status": "found" if deployed else "created"})

    return items


def ensure(kind, name, exists, create):
    if not exists:
        create()
    return {"kind": kind, "name": name, "status": "found" if exists else "created"}


# Three assessors, the judge, the ruling search and the ruling check. The scripts and prompts are in tasks.
def gen_ai_tasks():
    assessors = [
        gen_ai_task(f"assessor-{name}", prompt, tasks.ASSESSOR_SHAPE, tasks.ASSESSOR_CONTEXT, tasks.assessor_update(name))
        for name, prompt in tasks.ASSESSORS.items()
    ]
    judge = gen_ai_task("judge", tasks.JUDGE_PROMPT, tasks.JUDGE_SHAPE, tasks.JUDGE_CONTEXT, tasks.JUDGE_UPDATE)
    find = initial_query("find_ruling", "Finds the adjuster ruling closest to the damage that the assessors reported.", tasks.SEARCH_QUERY)
    search = gen_ai_task("ruling-search", tasks.SEARCH_PROMPT, tasks.SEARCH_SHAPE, tasks.SEARCH_CONTEXT, tasks.SEARCH_UPDATE, [find])
    read = initial_query("read_ruling", "Reads the condition of the ruling to check.", tasks.CHECK_QUERY)
    check = gen_ai_task("ruling-check", tasks.CHECK_PROMPT, tasks.CHECK_SHAPE, tasks.CHECK_CONTEXT, tasks.CHECK_UPDATE, [read])
    return [*assessors, judge, search, check]


# Every GenAI task has its own connection string, so each one can be pointed at a different model.
def gen_ai_task(name, prompt, shape, context, update, queries=None):
    return GenAiConfiguration(
        name=name,
        identifier=name,
        collection="Claims",
        connection_string_name=f"{name}-model",
        max_concurrency=tasks.MAX_CONCURRENCY,
        prompt=prompt,
        sample_object=shape,
        update_script=update,
        gen_ai_transformation=GenAiTransformation(context),
        queries=queries,
    )


# The query runs before the model answers and its results open the context; the model cannot run it itself.
def initial_query(name, description, query):
    options = AiAgentToolQueryOptions(allow_model_queries=False, add_to_initial_context=True)
    return AiAgentToolQuery(name=name, description=description, query=query, parameters_sample_object="{}", options=options)


# The connection string that points a task at the model, through the provider in MODEL_PROVIDER.
def chat_connection(name):
    match os.environ.get("MODEL_PROVIDER"):
        # A local server may take no key, but RavenDB refuses an empty one, so an empty key becomes a placeholder.
        case "openai":
            model = {"openai_settings": OpenAiSettings(os.environ.get("MODEL_API_KEY") or "none", need("MODEL_ENDPOINT"), need("MODEL_NAME"))}
        # Azure calls a deployment by its name, which the model name stands for.
        case "azure":
            model = {"azure_openai_settings": AzureOpenAiSettings(need("MODEL_API_KEY"), need("MODEL_ENDPOINT"), need("MODEL_NAME"), need("MODEL_NAME"))}
        case "ollama":
            model = {"ollama_settings": OllamaSettings(need("MODEL_ENDPOINT"), need("MODEL_NAME"))}
        # The client cannot send a Google settings object without a version; V1_Beta is the one RavenDB uses by default.
        case "google":
            model = {"google_settings": GoogleSettings(need("MODEL_NAME"), need("MODEL_API_KEY"), GoogleAiVersion.V1_Beta)}
        case _:
            raise SetupError("MODEL_PROVIDER must be openai, azure, ollama or google")
    return AiConnectionString(name, name, model_type=AiModelType.CHAT, **model)


def need(variable):
    if not os.environ.get(variable):
        raise SetupError(f"{variable} is not set")
    return os.environ[variable]


# The embeddings task vectorizes the condition of every ruling with the model built into RavenDB, for the ruling search to query.
def ruling_embeddings(connection):
    return EmbeddingsGenerationConfiguration(
        name=tasks.EMBEDDINGS_TASK,
        identifier=tasks.EMBEDDINGS_TASK,
        collection="Rulings",
        connection_string_name=connection,
        embeddings_path_configurations=[EmbeddingPathConfiguration("Condition", ChunkingOptions(ChunkingMethod.PLAIN_TEXT_SPLIT))],
        chunking_options_for_querying=ChunkingOptions(ChunkingMethod.PLAIN_TEXT_SPLIT),
    )


# Written once and not reported: it is data, and the desk index reads it. Running setup again keeps the rules an adjuster changed.
def put_default_settings(store):
    with store.open_session() as session:
        session.advanced.use_optimistic_concurrency = True
        session.store(Setting(), "settings/routing")
        try:
            session.save_changes()
        except ConcurrencyException:
            pass


def main():
    store = open_store()
    try:
        for item in setup(store):
            print(f"{item['kind']} {item['name']}: {item['status']}", flush=True)
        print("RavenDB is set up.", flush=True)
    except Exception as e:
        # A failed setup exits with an error, so the backend keeps waiting and the dashboard shows why.
        print(f"Setting up RavenDB failed: {e}. Fix the cause and restart setup.", file=sys.stderr, flush=True)
        sys.exit(1)
    finally:
        store.close()


if __name__ == "__main__":
    main()
