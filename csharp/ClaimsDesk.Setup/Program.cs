using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Raven.Client.Documents;

// The setup step. Aspire creates the Claims database and passes it here as the "claims" connection string.
// Setup fills the database, then exits; the backend starts only once it exited cleanly.
var builder = Host.CreateApplicationBuilder(args);
builder.AddRavenDBClient("claims");
builder.Services.AddHostedService<SetupAndExitWorker>();
await builder.Build().RunAsync();

sealed class SetupAndExitWorker(IDocumentStore store, IHostApplicationLifetime lifetime, ILogger<SetupAndExitWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            foreach (var item in await Setup.RunAsync(store))
                logger.LogInformation("{Kind} {Name}: {Status}", item.Kind, item.Name, item.Status);
            logger.LogInformation("RavenDB is set up.");
        }
        catch (Exception e)
        {
            // A failed setup exits with an error, so the backend keeps waiting and the dashboard shows why.
            logger.LogError(e, "Setting up RavenDB failed. Fix the cause and restart setup.");
            Environment.Exit(1);
            return;
        }
        // A graceful stop exits with 0, which releases the backend.
        lifetime.StopApplication();
    }
}
