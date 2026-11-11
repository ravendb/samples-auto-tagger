// Document classes. The class name decides the collection: Claim is Claims, Ruling is Rulings, Settings is Settings.
// Fields are PascalCase because the indexes and GenAI scripts read them by name.
// The photo is the claim's attachment. The statement is for people: no model reads it.

export class Claim {
  constructor(
    public Holder: string,
    public Policy: string,
    public Vehicle: string,
    public Statement: string,
    public Credit: string | null,
    public Reported: string,
  ) {}

  // Written inside RavenDB: by the judge, by the ruling check and by the adjuster's review.
  // These are the parts that the desk index reads. The app passes the rest through as stored.
  Decision?: { Severity: string | null; SeverityVotes: number };
  Check?: { Ruling: string | null; Severity: string | null; Applies: boolean };
  Review?: { Severity: string };
}

// A claim goes on the fast track, for an adjuster to verify at a glance, when its severity is at most FastTrackUpTo and, unless a ruling applies, at least MinAgreement assessors gave the judge's severity.
export class Settings {
  MinAgreement = 2;
  FastTrackUpTo = "moderate";
}

// An adjuster's review made reusable: when the ruling check finds Condition true for a photo, the claim gets Severity.
// The embeddings task vectorizes Condition.
export class Ruling {
  constructor(
    public Condition: string,
    public Severity: string,
    public ClaimId: string,
    public At: string,
  ) {}
}
