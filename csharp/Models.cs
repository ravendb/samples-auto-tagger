// Document classes. The class name decides the collection: Claim is Claims, Ruling is Rulings, Settings is Settings.
// The indexes and GenAI scripts read the fields by name.
// The photo is the claim's attachment. The statement is for people: no model reads it.

public record Claim(string Holder, string Policy, string Vehicle, string Statement, string? Credit, string Reported)
{
    // Written inside RavenDB: by the judge, by the ruling check and by the adjuster's review.
    public Decision? Decision { get; init; }
    public Check? Check { get; init; }
    public Review? Review { get; init; }
}

// The parts of a claim that the desk index reads. The app passes the rest through as stored.
public record Decision(string? Severity, int SeverityVotes);

public record Check(string? Ruling, string? Severity, bool Applies);

public record Review(string Severity);

// A claim goes on the fast track, for an adjuster to verify at a glance, when its severity is at most FastTrackUpTo and, unless a ruling applies, at least MinAgreement assessors gave the judge's severity.
public class Settings
{
    public int MinAgreement { get; set; } = 2;
    public string FastTrackUpTo { get; set; } = "moderate";
}

// An adjuster's review made reusable: when the ruling check finds Condition true for a photo, the claim gets Severity.
// The embeddings task vectorizes Condition.
public record Ruling(string Condition, string Severity, string ClaimId, string At);
