using CommunityToolkit.Aspire.Hosting.RavenDB;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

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
    .WithDataVolume()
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

// The backends never call a model: setup hands the settings to RavenDB.
IResourceBuilder<T> Configure<T>(IResourceBuilder<T> backend) where T : IResourceWithEndpoints, IResourceWithEnvironment, IResourceWithWaitSupport
{
    backend
        .WithHttpEndpoint(env: "PORT")
        .WithHttpHealthCheck("/api/info")
        .WithEnvironment("RAVENDB_URL", ravendb.GetEndpoint("http"))
        .WithEnvironment("MODEL_PROVIDER", provider)
        .WithEnvironment("MODEL_ENDPOINT", endpoint)
        .WithEnvironment("MODEL_NAME", model)
        .WithEnvironment("MODEL_API_KEY", key)
        .WaitFor(ravendb)
        .WithHttpCommand("/api/setup", "Set up RavenDB", commandName: "setup", commandOptions: new() { Method = HttpMethod.Post })
        // Setup creates only what is missing, so it runs every time the backend is ready.
        .OnResourceReady(async (resource, e, ct) =>
        {
            var logger = e.Services.GetRequiredService<ResourceLoggerService>().GetLogger(resource);
            try
            {
                using var http = new HttpClient();
                var response = await http.PostAsync(new Uri(new Uri(resource.GetEndpoint("http").Url), "/api/setup"), null, ct);
                var body = await response.Content.ReadAsStringAsync(ct);
                if (response.IsSuccessStatusCode) logger.LogInformation("RavenDB is set up: {Result}", body);
                else logger.LogError("Setting up RavenDB failed with {Status}: {Body}. Fix it and run Set up RavenDB.", (int)response.StatusCode, body);
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                logger.LogError(ex, "Setting up RavenDB failed. Run Set up RavenDB to try again.");
            }
        });
    return backend;
}

// Every backend serves the same API; the one named by --Backend runs, typescript by default.
IResourceBuilder<IResourceWithEndpoints> api = (builder.Configuration["Backend"] ?? "typescript") switch
{
    "csharp" => Configure(builder.AddProject<Projects.ClaimsDesk>("backend")),
    "python" => Configure(builder.AddPythonModule("backend", "../python", "app.main").WithUv()),
    "typescript" => Configure(builder.AddJavaScriptApp("backend", "../typescript", "dev")),
    var other => throw new ArgumentException($"--Backend is csharp, python or typescript, not {other}.")
};

builder.AddViteApp("frontend", "../frontend")
    .WithHttpEndpoint(port: 3000, env: "PORT")
    .WithEnvironment("BACKEND_URL", api.GetEndpoint("http"))
    .WithEnvironment("STUDIO_URL", ravendb.GetEndpoint("http"))
    .WithEnvironment("ORIGIN", "http://localhost:3000")
    // The app works only with the backend, so it waits for it.
    .WaitFor(api);

builder.Build().Run();
