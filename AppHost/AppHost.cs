using CommunityToolkit.Aspire.Hosting.RavenDB;

var builder = DistributedApplication.CreateBuilder(args);

// A parameter with a literal default ignores configuration, so the defaults are read here.
string Setting(string name, string fallback) => builder.Configuration[$"Parameters:{name}"] ?? fallback;

var providerName = Setting("model-provider", "openai");
var endpointUrl = Setting("model-endpoint", "https://api.openai.com/v1");

var provider = builder.AddParameter("model-provider", () => providerName)
    .WithDescription("The AI provider RavenDB calls: openai, azure, ollama or google.");
var endpoint = builder.AddParameter("model-endpoint", () => endpointUrl)
    .WithDescription("The base URL of the model server. A server on this machine is reached as host.docker.internal.");
var model = builder.AddParameter("model-name", () => Setting("model-name", "gpt-4o-mini"))
    .WithDescription("A model that accepts images. For azure, the name of its deployment.");

// The dashboard asks for a key only for a hosted model, the default OpenAI one included. A local server may take none.
var hosted = providerName is "azure" or "google"
    || Uri.TryCreate(endpointUrl, UriKind.Absolute, out var uri) && !uri.IsLoopback && uri.Host is not ("host.docker.internal" or "localhost");
var key = hosted
    ? builder.AddParameter("model-api-key", secret: true)
        .WithDescription("The API key of the model provider.")
    : builder.AddParameter("model-api-key", () => Setting("model-api-key", ""), secret: true)
        .WithDescription("Optional for a local server.");

var settings = RavenDBServerSettings.Unsecured();
settings.Port = 9360;
settings.TcpPort = 41360;

var ravendb = builder.AddRavenDB("ravendb", settings)
    .WithImage("ravendb/ravendb", "7.2-latest")
    // No data volume: every run starts with an empty RavenDB, and stopping the app deletes everything in it.
    .WithEnvironment("RAVEN_License_Eula_Accepted", "true")
    // RavenDB calls the model, so it is RavenDB that needs to reach the host.
    .WithContainerRuntimeArgs("--add-host=host.docker.internal:host-gateway");

// The license comes from a file when there is one: the one named by LicenseFile, or license.json at the repository root.
// Otherwise the dashboard asks for it as JSON.
var licenseFile = builder.Configuration["LicenseFile"] is { } named
    ? Path.GetFullPath(named)
    : Path.GetFullPath(Path.Combine(builder.AppHostDirectory, "..", "license.json"));
if (File.Exists(licenseFile))
{
    ravendb.WithBindMount(licenseFile, "/license/license.json", isReadOnly: true)
        .WithEnvironment("RAVEN_License_Path", "/license/license.json");
}
else if (builder.Configuration["LicenseFile"] is not null)
{
    throw new FileNotFoundException($"LicenseFile names {licenseFile}, which does not exist.");
}
else
{
    var license = builder.AddParameter("ravendb-license", secret: true)
        .WithDescription("Your RavenDB license as JSON, on one line. A free developer license works. Or put it in license.json at the repository root.");
    ravendb.WithEnvironment("RAVEN_License", license);
}

// Aspire creates the Claims database once RavenDB runs. Setup and the backend get it as the "claims" connection string and wait for it.
var database = ravendb.AddDatabase("claims", "Claims", ensureCreated: true);

// The stack starts in order: the database, then setup, which fills it and exits, then the backend, then the web app.
// Setup runs in the language of the backend, from the backend's own code. It creates only what is missing, so it is safe
// to restart in the dashboard. Only setup gets the model settings: it hands them to RavenDB, and the backend never calls a model.
IResourceBuilder<IResourceWithEndpoints> Chain<TSetup, TBackend>(IResourceBuilder<TSetup> setup, IResourceBuilder<TBackend> backend)
    where TSetup : class, IResourceWithEnvironment, IResourceWithWaitSupport
    where TBackend : class, IResourceWithEndpoints, IResourceWithEnvironment, IResourceWithWaitSupport
{
    setup
        .WithReference(database)
        .WaitFor(database)
        .WithEnvironment("MODEL_PROVIDER", provider)
        .WithEnvironment("MODEL_ENDPOINT", endpoint)
        .WithEnvironment("MODEL_NAME", model)
        .WithEnvironment("MODEL_API_KEY", key);
    backend
        .WithHttpEndpoint(env: "PORT")
        .WithHttpHealthCheck("/api/info")
        .WithReference(database)
        .WaitFor(database)
        .WaitForCompletion(setup);
    return backend;
}

// Every backend serves the same API; the one named by --Backend runs, typescript by default.
// Setup and the backend share one folder, so only setup installs its packages: the backend starts after setup has finished.
IResourceBuilder<IResourceWithEndpoints> api = (builder.Configuration["Backend"] ?? "typescript") switch
{
    "csharp" => Chain(
        builder.AddProject<Projects.ClaimsDesk_Setup>("setup"),
        builder.AddProject<Projects.ClaimsDesk>("backend")),
    "python" => Chain(
        builder.AddPythonModule("setup", "../python", "app.setup").WithUv(),
        builder.AddPythonModule("backend", "../python", "app.main").WithUv(install: false)),
    "typescript" => Chain(
        builder.AddJavaScriptApp("setup", "../typescript", "setup"),
        builder.AddJavaScriptApp("backend", "../typescript", "dev").WithNpm(install: false)),
    var other => throw new ArgumentException($"--Backend is csharp, python or typescript, not {other}.")
};

// Turning off the backend's install leaves its installer in the model, idle. It is removed, so the dashboard shows only what runs.
if (builder.Resources.FirstOrDefault(r => r.Name == "backend-installer") is { } idle)
    builder.Resources.Remove(idle);

builder.AddViteApp("frontend", "../frontend")
    .WithHttpEndpoint(port: 3000, env: "PORT")
    .WithEnvironment("BACKEND_URL", api.GetEndpoint("http"))
    .WithEnvironment("STUDIO_URL", ravendb.GetEndpoint("http"))
    .WithEnvironment("ORIGIN", "http://localhost:3000")
    // The app works only with the backend, so it waits for it.
    .WaitFor(api);

builder.Build().Run();
