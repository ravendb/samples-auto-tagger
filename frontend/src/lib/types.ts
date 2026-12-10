// The shapes the backends answer with. A Row is a line of the desk and a Detail is one claim.
// The capitalized fields are document fields, written by the GenAI tasks and the review; the lowercase ones belong to the API.
export type Severity = 'minor' | 'moderate' | 'severe';
export type Status = 'Assessing' | 'FastTracked' | 'CloserLook' | 'Dispatched';

export interface Row {
	id: string;
	holder: string;
	vehicle: string;
	reported: string;
	status: Status;
	reason: string | null;
	severity: Severity | null;
	ruling: string | null;
}

export interface Part {
	Part: string;
	Reason: string;
}

export interface Assessment {
	Severity: Severity | null;
	SeverityReason: string;
	Parts: Part[];
	At: string;
}

export interface Verdict extends Part {
	Keep: boolean;
	Votes: number;
}

export interface Decision {
	Severity: Severity | null;
	SeverityReason: string;
	SeverityVotes: number;
	Parts: Verdict[];
	At: string;
}

export interface Check {
	Ruling: string | null;
	Condition?: string | null;
	Severity?: Severity | null;
	Complete?: boolean;
	Applies: boolean;
	Statements: { Statement: string; Holds: boolean; Seen: string }[];
	At: string;
}

export interface Review {
	Severity: Severity;
	Parts: string[];
	Note: string;
	Ruling: string | null;
	At: string;
}

export interface Detail extends Row {
	policy: string;
	statement: string;
	credit: string | null;
	assessments: Record<string, Assessment>;
	decision: Decision | null;
	check: Check | null;
	review: Review | null;
	token: number;
}

export interface Stats {
	status: Partial<Record<Status, number>>;
	severity: Partial<Record<Severity, number>>;
}

export interface Settings {
	minAgreement: number;
	fastTrackUpTo: Severity;
}

export interface RulingRow {
	id: string;
	condition: string;
	severity: Severity;
	claimId: string;
	at: string;
	applied: number;
	checked: number;
	embedded: boolean;
}
