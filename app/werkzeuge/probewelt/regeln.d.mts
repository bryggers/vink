export type ProbeRegel = {
	name: string;
	query: string;
	wartezeit: number;
	halten?: number;
	labels: { severity: string };
	annotations: Record<string, string>;
	reihe?: Record<string, (t: number) => number>;
};
export const GRUPPEN: { name: string; intervall: number; regeln: ProbeRegel[] }[];
export function labels_aus(s: string): Record<string, string>;
export type Lage = Record<
	string,
	{ zustand: 'firing' | 'pending'; labels: Record<string, string>; wert?: number; seit: string; annotations?: Record<string, string> }[]
>;
export function rules_antwort(art?: 'vmalert' | 'prometheus', lage?: Lage, jetzt?: Date): unknown;
