using System.Text.Json;

// The GenAI tasks that run on every claim, written as RavenDB scripts and prompts.
// Each task starts when the fields it reads exist, and writes its own field of the claim:
//   assessors      read the photo                                  write Assessments.<name>
//   judge          reads the photo and Assessments                 writes Decision
//   ruling search  reads Assessments and searches the rulings      writes Candidate, or Check when no ruling is found
//   ruling check   reads the photo and the condition of Candidate  writes Check
// Only the photo reaches a model: no context holds the customer's statement or any other text of the claim.
// The comments inside the scripts are stored with the tasks, so Studio shows them.
// Static fields initialize in textual order, so each one comes after the fields it reads.
public static class Tasks
{
    // Parallel model calls allowed per GenAI task.
    public const int MaxConcurrency = 2;

    public const string EmbeddingsTask = "ruling-embeddings";

    public static readonly string[] Severities = ["minor", "moderate", "severe"];

    // The scripts keep only these names, so the same damage gets the same name from every assessor.
    // Only outside parts: a photo of the outside cannot show the inside, and the model names inside parts it cannot see.
    public static readonly string[] Parts = ["front bumper", "rear bumper", "hood", "trunk", "roof", "windshield", "side window", "rear window", "door", "fender", "headlight", "taillight", "grille", "side mirror", "wheel"];

    const string SeverityScale = """
        Severity:
        - minor: scratches, scuffs or small dents only; nothing needs replacing and the car can be driven.
        - moderate: one area of the car is hit and its panels or lights need repair or replacement, but the cabin keeps its shape and no airbag went off.
        - severe: the cabin or roof is deformed, an airbag went off, the car burned or was flooded, or several sides are hit: probably a total loss.
        """;

    static readonly string Rules = $"""
        Parts lists only the parts that show visible damage: dented, crushed, cracked, broken, torn, scratched or missing. A part that is visible but intact is not listed. Use only these names: {string.Join(", ", Parts)}.
        {SeverityScale}
        Report only what the photo shows, with a short reason for each part.
        """;

    // Each assessor looks at the photo from another trade, so their agreement is more than one question asked three times.
    // They may share one model, so some of their mistakes still match; each has its own connection string to change that.
    public static readonly Dictionary<string, string> Assessors = new()
    {
        ["adjuster"] = $"You are a motor claims adjuster. A customer sent this photo with a claim. Which parts of the vehicle are damaged, and how serious is it?\n{Rules}",
        ["estimator"] = $"You are a body shop estimator. Which parts of this vehicle would you have to repair or replace, and how big is the job?\n{Rules}",
        ["inspector"] = $"You inspect vehicles after accidents. Is this car still safe to drive? Name each damaged part and judge how serious the damage is.\n{Rules}",
    };

    // Script functions, appended to the scripts that call them.
    const string WithPhoto = """
        // Adds the photo of the claim to what the model sees, in the photo's own image format.
        function withPhoto(claim, context) {
            const photo = claim['@metadata']['@attachments'][0];
            const image = loadAttachment(photo.Name);
            return photo.ContentType === 'image/png' ? context.withPng(image) : context.withJpeg(image);
        }
        """;

    const string Clean = """
        function clean(text) {
            return String(text).toLowerCase().trim();
        }
        """;

    public const string AssessorContext = $$"""
        // An assessor sees the photo of the claim and nothing else.
        withPhoto(this, ai.genContext({ Task: 'Assess the damage in the attached photo.' }));

        {{WithPhoto}}
        """;

    // RavenDB turns each shape into a JSON schema and sends every string value as the description of its field, so the values describe the field instead of giving an example.
    public const string AssessorShape = """
        {
          "Parts": [
            { "Part": "A damaged part, named from the list of parts", "Reason": "What the photo shows on this part" }
          ],
          "Severity": "minor, moderate or severe, from the severity scale",
          "SeverityReason": "Why the damage has this severity"
        }
        """;

    public static string AssessorUpdate(string name) => $$"""
        // Writes the answer under Assessments.{{name}}, keeping only what the desk knows:
        // a part from the list, each part once, and a severity from the scale.
        const PARTS = {{JsonSerializer.Serialize(Parts)}};
        const SEVERITIES = {{JsonSerializer.Serialize(Severities)}};

        const parts = [];
        for (const { Part, Reason } of $output.Parts) {
            const part = clean(Part);
            if (PARTS.includes(part) && parts.every(p => p.Part !== part))
                parts.push({ Part: part, Reason });
        }
        const severity = clean($output.Severity);

        this.Assessments = this.Assessments || {};
        this.Assessments.{{name}} = {
            Severity: SEVERITIES.includes(severity) ? severity : null,
            SeverityReason: $output.SeverityReason,
            Parts: parts,
            At: new Date().toISOString()
        };

        {{Clean}}
        """;

    public static readonly string JudgeContext = $$"""
        // The judge waits for every assessor. A script that creates no context skips the claim,
        // and RavenDB runs it again when the claim changes.
        const assessors = {{JsonSerializer.Serialize(Assessors.Keys)}};
        const assessments = this.Assessments || {};
        if (assessors.some(name => !assessments[name]))
            return;

        // The judge sees the photo and what each assessor wrote. It never sees an adjuster's ruling.
        withPhoto(this, ai.genContext({
            Assessments: assessors.map(name => {
                const { Severity, SeverityReason, Parts } = assessments[name];
                return { Assessor: name, Severity, SeverityReason, Parts };
            })
        }));

        {{WithPhoto}}
        """;

    public const string JudgePrompt = $"""
        You are the senior assessor of a motor insurance claim. Three assessors looked at the photo of the damaged car, and their assessments are in the context.
        Look at the photo yourself and decide the severity of the damage.
        {SeverityScale}
        For every part an assessor proposed, keep it only when the photo shows damage on it, and give a short reason either way. Never add a part that no assessor proposed.
        """;

    public const string JudgeShape = """
        {
          "Severity": "minor, moderate or severe, from the severity scale",
          "SeverityReason": "Why the damage has this severity",
          "Parts": [
            { "Part": "A part that an assessor proposed, named as the assessor named it", "Keep": true, "Reason": "Whether the photo shows damage on this part" }
          ]
        }
        """;

    public static readonly string JudgeUpdate = $$"""
        // Writes the automated assessment under Decision and appends it to the history.
        // The script, not the prompt, enforces the rules: a part is kept only when most
        // assessors named it and the judge confirmed it on the photo.
        const SEVERITIES = {{JsonSerializer.Serialize(Severities)}};
        const assessments = Object.values(this.Assessments);

        // How many assessors named each part.
        const votes = {};
        for (const { Parts } of assessments)
            for (const { Part } of Parts)
                votes[Part] = (votes[Part] || 0) + 1;

        // One verdict for every part an assessor named. A part that only the judge named is ignored.
        const parts = Object.keys(votes).map(part => {
            const verdict = $output.Parts.find(p => clean(p.Part) === part);
            const majority = votes[part] * 2 > assessments.length;
            let reason = 'Most assessors did not name it.';
            if (majority)
                reason = verdict ? verdict.Reason : 'The judge gave no verdict, so the part is dropped.';
            return {
                Part: part,
                Keep: majority && verdict !== undefined && verdict.Keep === true,
                Reason: reason,
                Votes: votes[part]
            };
        });

        // An unknown severity counts as none. The votes are the assessors that gave the judge's severity.
        const answer = clean($output.Severity);
        const severity = SEVERITIES.includes(answer) ? answer : null;
        const severityVotes = severity ? assessments.filter(a => a.Severity === severity).length : 0;

        this.Decision = {
            Severity: severity,
            SeverityReason: $output.SeverityReason,
            SeverityVotes: severityVotes,
            Parts: parts,
            At: new Date().toISOString()
        };
        this.History = this.History || [];
        this.History.push({
            Kind: 'Decision',
            At: this.Decision.At,
            Severity: severity,
            SeverityVotes: severityVotes,
            Parts: parts.filter(p => p.Keep).map(p => p.Part)
        });

        {{Clean}}
        """;

    // A GenAI task cannot run a query without a model call, and every context field reaches the model as text.
    // So the ruling step is two tasks: the search sees the assessments and only copies the id of the ruling that the vector search found;
    // the check sees the photo and that ruling's condition, and nothing that the assessors wrote.

    public static readonly string SearchContext = $$"""
        // The ruling search waits for every assessor, as the judge does.
        const assessors = {{JsonSerializer.Serialize(Assessors.Keys)}};
        const assessments = this.Assessments || {};
        if (assessors.some(name => !assessments[name]))
            return;

        // Describes the damage in words: every part and every severity that an assessor reported.
        const reports = assessors.map(name => assessments[name]);
        const parts = new Set(reports.flatMap(report => report.Parts.map(p => p.Part)));
        const severities = new Set(reports.map(report => report.Severity).filter(Boolean));
        const query = 'Damaged: ' + [...parts].sort().join(', ') + '. Rated ' + [...severities].sort().join(' or ') + '.';

        // The query tool runs its vector search with this query before the model answers.
        // Recheck is part of the context, so raising it makes RavenDB search again.
        ai.genContext({ Recheck: this.Recheck || 0, query });
        """;

    public const string SearchPrompt = """
        A search found the adjuster ruling closest to this claim and put it in the context. Copy its id.
        When the context holds no ruling, leave the id empty.
        """;

    public const string SearchShape = """{ "Id": "The id of the ruling in the context, copied exactly, or an empty string when the context holds no ruling" }""";

    public const string SearchUpdate = """
        // The model copied the id of the closest ruling, or left it empty. The update script does not see the search result,
        // so it confirms only that the id is a ruling; the ruling check still judges that ruling's condition on the photo.
        const ruling = $output.Id ? load($output.Id) : null;
        if (ruling !== null && ruling['@metadata']['@collection'] === 'Rulings') {
            // The ruling check takes the candidate from here.
            this.Candidate = $output.Id;
        } else {
            // With no ruling to check, the check is settled at once.
            this.Candidate = null;
            this.Check = { Ruling: null, Applies: false, At: new Date().toISOString() };
        }
        """;

    public const string SearchQuery = $"""
        from 'Rulings'
        where vector.search(embedding.text(Condition, ai.task('{EmbeddingsTask}')), $query)
        select id() as Id, Condition
        limit 1
        """;

    public const string CheckContext = $$"""
        // The ruling check runs only for a claim that the ruling search gave a candidate.
        if (!this.Candidate)
            return;

        // The model sees the photo, and the query tool reads the condition of this ruling.
        // It sees nothing that the assessors wrote, and not the outcome of the ruling.
        withPhoto(this, ai.genContext({ Ruling: this.Candidate }));

        {{WithPhoto}}
        """;

    // The condition reaches the model as a query result: written into the context, the model accepts it even for wrecks.
    public const string CheckQuery = "from 'Rulings' where id() = $Ruling select id() as Id, Condition";

    // The model never sees the ruling's outcome: with it, it argues with the adjuster instead of judging the photo.
    // One verdict per statement: asked for one verdict on the whole condition, the model accepts wrecks.
    public const string CheckPrompt = """
        An adjuster wrote the condition of the ruling in the context about a damaged car.
        Split the condition into its statements, in order and word for word, so that together they repeat the whole condition. Then decide, for each one, whether the photo shows it is true.
        """;

    public const string CheckShape = """
        {
          "Statements": [
            {
              "Statement": "One statement of the condition, copied word for word",
              "Holds": true,
              "Seen": "What the photo shows about this statement"
            }
          ]
        }
        """;

    public const string CheckUpdate = """
        // $input is the context the model answered, so the check names the ruling it judged.
        const ruling = load($input.Ruling);
        const statements = $output.Statements || [];

        // The model splits the condition, so the script checks the split: joined in order, the statements
        // must repeat the condition word for word. A statement left out or reworded leaves the condition unchecked.
        const complete = ruling !== null && statements.length > 0
            && words(statements.map(s => s.Statement).join(' ')) === words(ruling.Condition);

        // The ruling applies only when the photo shows every statement of the whole condition.
        // The outcome is copied from the ruling, as the adjuster decided it.
        this.Check = {
            Ruling: $input.Ruling,
            Condition: ruling ? ruling.Condition : null,
            Severity: ruling ? ruling.Severity : null,
            Complete: complete,
            Applies: complete && statements.every(s => s.Holds === true),
            Statements: statements,
            At: new Date().toISOString()
        };
        this.History = this.History || [];
        this.History.push({ Kind: 'Ruling', At: this.Check.At, Ruling: $input.Ruling, Applies: this.Check.Applies });

        // The words of a text in order, ignoring case, punctuation and spacing.
        function words(text) {
            return String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ');
        }
        """;

    // Sets the adjuster's review and appends it to the history, atomically on the server.
    public const string ReviewPatch = """
        this.Review = { Severity: args.severity, Parts: args.parts, Note: args.note, Ruling: args.ruling, At: args.at };
        this.History = this.History || [];
        this.History.push({ Kind: 'Adjuster', At: args.at, Severity: args.severity, Parts: args.parts, Note: args.note, Ruling: args.ruling });
        """;

    // Every other claim that needs a closer look, and that no ruling applies to, searches the rulings again, so a new ruling can move it to the fast track. A ruling that already applies is never replaced.
    public const string Recheck = "from index 'Claims/Desk' where Status = 'CloserLook' and Ruling = null and id() != $claim update { this.Recheck = (this.Recheck || 0) + 1; }";
}
