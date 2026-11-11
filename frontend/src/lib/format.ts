import type { Row } from './types';

// Fixed locale and zone: the server and the browser render the same text.
export const when = (iso: string) =>
	new Date(iso).toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// The id in a route is the document id without its collection.
export const slug = (id: string) => id.split('/')[1];

// Time from the claim's arrival to a task's answer.
export function after(from: string, to: string) {
	const s = Math.round((Date.parse(to) - Date.parse(from)) / 1000);
	return s < 120 ? `${s} s` : s < 7200 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`;
}

export const claimNo = (id: string) => `Claim ${slug(id)}`;

export const rulingNo = (id: string) => `Ruling ${slug(id).split('-')[0]}`;

// The assessors by task name, as the pages call them.
export const ASSESSORS: Record<string, string> = {
	adjuster: 'Claims adjuster',
	estimator: 'Body shop estimator',
	inspector: 'Safety inspector'
};

export const SEVERITY_TEXT = {
	minor: 'Minor damage',
	moderate: 'Moderate damage',
	severe: 'Severe damage'
} as const;

// What the desk says about a claim.
export function outcome(r: Row) {
	if (r.status === 'Assessing') return 'Being assessed';
	if (r.status === 'Dispatched') return 'Verified and dispatched';
	if (r.status === 'CloserLook') return r.reason ?? 'Needs a closer look';
	return r.ruling ? `Ready to verify: ${rulingNo(r.ruling)} applies` : 'Ready to verify';
}

// What the customer is told about the same claim.
export function customerStatus(r: Row) {
	if (r.status === 'Assessing') return { title: 'We are looking at your photo', text: 'This usually takes about a minute. You can keep this page open.' };
	if (r.status === 'FastTracked')
		return { title: 'An adjuster is checking the assessment', text: 'Your photo is assessed. An adjuster verifies the assessment, usually within minutes, and then dispatches your claim.' };
	if (r.status === 'Dispatched') return { title: 'Your claim is dispatched', text: 'An adjuster verified the assessment. We sent the next steps to your email.' };
	return { title: 'An adjuster is taking a closer look', text: 'Your claim needs a person to look at it more closely. Expect a call within one working day.' };
}
