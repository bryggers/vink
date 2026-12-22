/** Was eine Person oder ein Programm falsch eingegeben hat, mit fertigem Text. */
export class EingabeFehler extends Error {
	constructor(
		text: string,
		readonly status: 400 | 403 | 404 | 409 | 413 | 422 | 503 = 400
	) {
		super(text);
		this.name = 'EingabeFehler';
	}
}
