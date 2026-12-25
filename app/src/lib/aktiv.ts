/** Die Zeile unter „Aktiv“, in Stücken: Was rot ist, steht auch fett. Getestet in tests/aktiv.test.ts. */
export type Satzteil = { text: string; rot?: true };

const KRITISCH = 'critical';

/**
 * Wie viele Alarme aktiv sind. `null`: Es gibt nichts zu zählen, dort steht
 * „Alles ruhig“.
 *
 * Stummgeschaltete zählen nicht, dafür schaltet man sie stumm. Nur ein
 * kritischer schon: Ein Haken und „Alles ruhig“ über einem stummen Rauchmelder
 * wären eine Entwarnung, die niemand gegeben hat. Warnungen lassen es ruhig
 * sein, sonst stünde das Wort bei einem dauerhaft stummen Funkgerät nie da.
 */
export function zeile_aktiv(alarme: { schwere: string; unterdrueckt: boolean }[]): Satzteil[] | null {
	const laut = alarme.filter((a) => !a.unterdrueckt);
	const n = laut.length;
	const kritisch = (n ? laut : alarme).filter((a) => a.schwere === KRITISCH).length;
	if (n === 0) {
		if (kritisch === 0) return null;
		return [{ text: `${kritisch}\u00a0${kritisch === 1 ? 'kritischer Alarm' : 'kritische Alarme'} aktiv`, rot: true }, { text: ', stummgeschaltet.' }];
	}
	const alle = `${n}\u00a0${n === 1 ? 'Alarm' : 'Alarme'} aktiv`;
	if (kritisch === 0) return [{ text: `${alle}.` }];
	return [{ text: `${alle}, ` }, { text: `${kritisch === n && n > 1 ? 'alle' : kritisch}\u00a0kritisch`, rot: true }, { text: '.' }];
}
