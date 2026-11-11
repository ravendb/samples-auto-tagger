# Document classes. The class name decides the collection: Claim is Claims, Ruling is Rulings, Setting is Settings.
# Fields are PascalCase because the indexes and GenAI scripts read them by name.
# The photo is the claim's attachment. The statement is for people: no model reads it.


class Claim:
    def __init__(self, Holder=None, Policy=None, Vehicle=None, Statement=None, Credit=None, Reported=None):
        self.Holder = Holder
        self.Policy = Policy
        self.Vehicle = Vehicle
        self.Statement = Statement
        self.Credit = Credit
        self.Reported = Reported


# A claim goes on the fast track, for an adjuster to verify at a glance, when its severity is at most FastTrackUpTo and, unless a ruling applies, at least MinAgreement assessors gave the judge's severity.
class Setting:
    def __init__(self, MinAgreement=2, FastTrackUpTo="moderate"):
        self.MinAgreement = MinAgreement
        self.FastTrackUpTo = FastTrackUpTo


# An adjuster's review made reusable: when the ruling check finds Condition true for a photo, the claim gets Severity.
# The embeddings task vectorizes Condition.
class Ruling:
    def __init__(self, Condition=None, Severity=None, ClaimId=None, At=None):
        self.Condition = Condition
        self.Severity = Severity
        self.ClaimId = ClaimId
        self.At = At
