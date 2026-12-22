/**
 * Rezeptbilder im Browser verkleinern, bevor sie hochgeladen werden.
 *
 * Ein Foto vom iPhone wiegt roh drei bis fuenf Megabyte. Vink legt die
 * Bilder in der Datenbank ab, damit sie im taeglichen Dump stecken –
 * also muessen sie klein sein, sonst waechst der Dump mit jedem Rezept
 * um ein Vielfaches dessen, was man am Ende sieht.
 *
 * 1600 Pixel an der langen Kante reichen fuer jedes Geraet im Haus
 * (iPhone-Breite mal drei) und ergeben als JPEG ein paar hundert
 * Kilobyte.
 */

/** Was der Server annimmt. Grosszuegig, aber nicht unbegrenzt. */
export const HOECHSTGROESSE = 3 * 1024 * 1024;

export async function bild_verkleinern(
	datei: File,
	lange_kante = 1600,
	guete = 0.82
): Promise<Blob> {
	// `from-image` dreht Hochformat-Fotos richtig herum: Das iPhone
	// speichert die Drehung sonst nur als EXIF-Angabe, und auf der
	// Leinwand laege das Bild quer.
	const bild = await createImageBitmap(datei, { imageOrientation: 'from-image' });

	const mass = Math.max(bild.width, bild.height);
	const faktor = mass > lange_kante ? lange_kante / mass : 1;
	const breite = Math.round(bild.width * faktor);
	const hoehe = Math.round(bild.height * faktor);

	const leinwand = document.createElement('canvas');
	leinwand.width = breite;
	leinwand.height = hoehe;

	const stift = leinwand.getContext('2d');
	if (!stift) throw new Error('Der Browser gibt keine Zeichenfläche her.');
	stift.drawImage(bild, 0, 0, breite, hoehe);
	bild.close();

	const blob = await new Promise<Blob | null>((fertig) =>
		leinwand.toBlob(fertig, 'image/jpeg', guete)
	);
	if (!blob) throw new Error('Das Bild ließ sich nicht umwandeln.');
	return blob;
}
