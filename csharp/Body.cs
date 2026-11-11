using System.Text.Json;
using System.Text.Json.Serialization;

// Reads request bodies strictly: a malformed body or one with unexpected keys is refused, so a handler only sees well-formed input.
static class Body
{
    // Keys are camelCase. An unknown key, a missing required one, a value of another type or a null for a non-nullable field fails the read.
    static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true,
    };

    public static readonly IResult Invalid = Results.BadRequest(new { error = "invalid request body" });

    // A multipart body. Anything that is not a readable multipart body with at least one part returns null.
    public static async Task<IFormCollection?> ReadForm(HttpRequest request)
    {
        if (request.ContentType?.StartsWith("multipart/form-data", StringComparison.OrdinalIgnoreCase) != true)
            return null;
        try
        {
            var form = await request.ReadFormAsync();
            return form.Count == 0 && form.Files.Count == 0 ? null : form;
        }
        catch (Exception e) when (e is InvalidDataException or IOException or BadHttpRequestException)
        {
            return null;
        }
    }

    // Reads the body as one JSON object of type T, whatever its content type. Anything else, an empty body included, returns null.
    public static async Task<T?> Read<T>(HttpRequest request) where T : class
    {
        using var buffer = new MemoryStream();
        await request.Body.CopyToAsync(buffer);
        try
        {
            // Unlike the stream overload, the byte overload keeps a leading byte order mark, so the parser refuses it.
            return JsonSerializer.Deserialize<T>(buffer.ToArray(), Options);
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
