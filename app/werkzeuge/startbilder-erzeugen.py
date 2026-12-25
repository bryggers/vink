#!/usr/bin/env python3
"""Startbilder für Vink vom Home-Bildschirm.

launching.md: Das Startbild soll fast genau wie die erste Seite aussehen,
ohne Text und ohne Logo, passend zu hell und dunkel. iOS zeigt es, bis
die erste Seite da ist; ohne passendes Bild blitzt es weiß auf.

Gezeichnet wird nur der Seitengrund und die leere Tab-Kapsel unten
(iPhone) bzw. die feste Seitenleiste links (iPad, bis 1099 pt schmal,
darüber 240 pt).

Maße aus routes/+layout.svelte (Kapsel höchstens 360 pt breit, mittig);
ändern sie sich, hier nachziehen und neu erzeugen.
Aufruf aus app/:  python3 werkzeuge/startbilder-erzeugen.py
Schreibt static/start/*.png und gibt die <link>-Zeilen für app.html aus.
"""
import math
import os
import struct
import zlib

ZIEL = os.path.join(os.path.dirname(__file__), '..', 'static', 'start')

# Farben aus app.css (hell, dunkel). Glas als RGBA wie dort.
FARBEN = {
    'hell': {
        'grund': (0xF2, 0xF2, 0xF7),
        'glas': (255, 255, 255, 0.64),
        'seitengrund': (0xE9, 0xE9, 0xEF),
        'linie': (0xD1, 0xD1, 0xD6),
        'woelbung': 0.18,
        'glanz': (1.0, 0.45),  # Lichtkante oben, leise
        'kante': (0, 0, 0, 0.07),
        # box-shadow: (dy, Unschärfe, RGBA) in pt
        'schatten': [(8, 26, (0, 0, 0, 0.11)), (1, 3, (0, 0, 0, 0.07))],
    },
    'dunkel': {
        'grund': (0x00, 0x00, 0x00),
        'glas': (44, 44, 48, 0.6),
        'seitengrund': (0x14, 0x14, 0x16),
        'linie': (0x38, 0x38, 0x3A),
        'woelbung': 0.06,
        'glanz': (0.45, 0.1),
        'kante': (0, 0, 0, 0.5),
        'schatten': [(8, 26, (0, 0, 0, 0.6))],
    },
}

# Maße in pt aus routes/+layout.svelte und app.css.
KAPSEL_HOEHE = 58      # --kapsel-hoehe
KAPSEL_RAND = 16       # mindestens, --seitenrand
KAPSEL_MAX = 360       # höchstens so breit
SCHMAL_BREITE = 84     # --seitenleiste-platz ab 768 px
SEITENLEISTE_BREITE = 240  # --seitenleiste-platz ab 1100 px

# (Breite, Höhe in pt hochkant, Pixeldichte, sicherer Bereich unten in pt)
IPHONES = [
    (375, 812, 3, 34), (390, 844, 3, 34), (393, 852, 3, 34), (402, 874, 3, 34),
    (414, 896, 2, 34), (414, 896, 3, 34), (428, 926, 3, 34), (430, 932, 3, 34),
    (440, 956, 3, 34),
]
IPADS = [
    (744, 1133, 2, 20), (768, 1024, 2, 0), (810, 1080, 2, 20), (820, 1180, 2, 20),
    (834, 1112, 2, 0), (834, 1194, 2, 20), (834, 1210, 2, 20), (1024, 1366, 2, 20),
    (1032, 1376, 2, 20),
]


def png(pfad, breite, hoehe, zeile_fuer):
    """zeile_fuer(y) liefert die Bytes einer Zeile (RGB)."""
    roh = bytearray()
    for y in range(hoehe):
        roh.append(0)
        roh += zeile_fuer(y)

    def block(art, daten):
        return struct.pack('>I', len(daten)) + art + daten + struct.pack('>I', zlib.crc32(art + daten) & 0xFFFFFFFF)

    with open(pfad, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n')
        f.write(block(b'IHDR', struct.pack('>IIBBBBB', breite, hoehe, 8, 2, 0, 0, 0)))
        f.write(block(b'IDAT', zlib.compress(bytes(roh), 9)))
        f.write(block(b'IEND', b''))


def mischen(unten, farbe, a):
    return [u + (f - u) * a for u, f in zip(unten, farbe)]


def abstand(x, y, form):
    """Abstand zum Rand des abgerundeten Rechtecks in pt, innen negativ."""
    x0, y0, x1, y1, r = form
    hx, hy = (x1 - x0) / 2, (y1 - y0) / 2
    qx = abs(x - (x0 + hx)) - (hx - r)
    qy = abs(y - (y0 + hy)) - (hy - r)
    return math.hypot(max(qx, 0), max(qy, 0)) + min(max(qx, qy), 0) - r


def anteil(d, p, a, b):
    """Wie viel eines Bildpunkts (Mitte d, Breite p) im Band a..b liegt."""
    return max(0.0, min(b, d + p / 2) - max(a, d - p / 2)) / p


def glas_zeichnen(w, h, dichte, form, farben):
    """Rechnet eine Glasform. Liefert die berührten Zeilen als
    {Zeile: [RGB je Bildpunkt]} für die Spalten sx0 bis sx1."""
    x0, y0, x1, y1, r = form
    p = 1 / dichte
    grund = list(farben['grund'])
    gr, gg, gb, ga = farben['glas']
    fuell = mischen(grund, (gr, gg, gb), ga)
    schwarz = grund == [0, 0, 0]
    schatten = [] if schwarz else farben['schatten']
    hof = 37 if schatten else 2  # wie weit Schatten und Kante reichen, pt
    hoehe = y1 - y0
    glanz, leise = farben['glanz']

    def flaeche(y):
        t = (y - y0) / hoehe
        farbe = fuell
        if t < 0.45:
            farbe = mischen(farbe, (255, 255, 255), farben['woelbung'] * (1 - t / 0.45))
        return farbe

    def licht(y):
        t = (y - y0) / hoehe
        if t < 0.22:
            return glanz + (leise - glanz) * t / 0.22
        if t < 0.5:
            return leise * (1 - (t - 0.22) / 0.28)
        if t < 0.7:
            return 0.0
        return leise * (t - 0.7) / 0.3

    zy0 = max(0, int((y0 - hof) * dichte))
    zy1 = min(h, int((y1 + hof) * dichte) + 1)
    sx0 = max(0, int((x0 - hof) * dichte))
    sx1 = min(w, int((x1 + hof) * dichte) + 1)
    zeilen = {}
    for py in range(zy0, zy1):
        y = (py + 0.5) * p
        zeile = zeilen[py] = [grund] * (sx1 - sx0)
        innen = flaeche(y)
        a_licht = licht(y)
        # Ganz innen (jenseits Lichtkante und Glättung) gilt eine Farbe je
        # Zeile; nur Rand und Schatten werden einzeln gerechnet.
        dy = abs(y - (y0 + y1) / 2) - ((y1 - y0) / 2 - r)
        if dy <= 0:
            halb = (x1 - x0) / 2 - 1 - p
        elif dy < r - 1 - p:
            halb = (x1 - x0) / 2 - r + math.sqrt((r - 1 - p) ** 2 - dy ** 2)
        else:
            halb = -1
        mitte = (x0 + x1) / 2
        ix0 = int(math.ceil((mitte - halb) * dichte)) if halb > 0 else sx1
        ix1 = int((mitte + halb) * dichte) if halb > 0 else sx1
        for px in range(sx0, sx1):
            if ix0 <= px < ix1:
                zeile[px - sx0] = innen
                continue
            x = (px + 0.5) * p
            d = abstand(x, y, form)
            farbe = grund
            drin = anteil(d, p, -1e9, 0)
            if drin < 1:
                for sdy, unschaerfe, (sr, sg, sb, sa) in schatten:
                    ds = abstand(x, y - sdy, form)
                    a = sa * 0.5 * math.erfc(ds / (unschaerfe / 2 * math.sqrt(2)))
                    farbe = mischen(farbe, (sr, sg, sb), a * (1 - drin))
                kr, kg, kb, ka = farben['kante']
                farbe = mischen(farbe, (kr, kg, kb), ka * anteil(d, p, 0, 0.5))
            if drin > 0:
                glas = mischen(innen, (255, 255, 255), a_licht * anteil(d, p, -1, 0))
                farbe = mischen(farbe, glas, drin)
            zeile[px - sx0] = farbe
    return zeilen, sx0, sx1


def bild(w_pt, h_pt, dichte, unten_pt, farben):
    w, h = w_pt * dichte, h_pt * dichte
    if w_pt >= 768:
        # Feste Leiste links, innen an der Kante 0,5 pt Haarlinie.
        breite = (SCHMAL_BREITE if w_pt < 1100 else SEITENLEISTE_BREITE) * dichte
        strich = max(1, dichte // 2)
        zeile = (
            bytes(farben['seitengrund']) * (breite - strich)
            + bytes(farben['linie']) * strich
            + bytes(farben['grund']) * (w - breite)
        )
        return w, h, lambda y: zeile

    # Tab-Kapsel: 16 pt von den Seiten, unten --kapsel-unten.
    unten = max(16, unten_pt - 16)
    breite = min(w_pt - 2 * KAPSEL_RAND, KAPSEL_MAX)
    links = (w_pt - breite) / 2
    form = (links, h_pt - unten - KAPSEL_HOEHE, links + breite, h_pt - unten, KAPSEL_HOEHE / 2)
    zeilen, sx0, sx1 = glas_zeichnen(w, h, dichte, form, farben)

    leer = bytes(farben['grund']) * w

    def zeile_fuer(y):
        if y not in zeilen:
            return leer
        merk = {}
        mitte = bytearray()
        for bp in zeilen[y]:
            b = merk.get(id(bp))
            if b is None:
                b = merk[id(bp)] = bytes(max(0, min(255, int(c + 0.5))) for c in bp)
            mitte += b
        return leer[: sx0 * 3] + bytes(mitte) + leer[sx1 * 3 :]

    return w, h, zeile_fuer


def main():
    os.makedirs(ZIEL, exist_ok=True)
    zeilen = []
    geraete = [(g, 'portrait') for g in IPHONES] + [(g, o) for g in IPADS for o in ('portrait', 'landscape')]
    for (w_pt, h_pt, dichte, unten_pt), lage in geraete:
        bw, bh = (w_pt, h_pt) if lage == 'portrait' else (h_pt, w_pt)
        for schema, farben in FARBEN.items():
            name = f'start-{bw}x{bh}@{dichte}-{schema}.png'
            w, h, zeile = bild(bw, bh, dichte, unten_pt, farben)
            png(os.path.join(ZIEL, name), w, h, zeile)
            farbschema = 'light' if schema == 'hell' else 'dark'
            # Am iPhone genügen Breite und Dichte. Mit der Höhe dazu fand iOS 27 kein Bild mehr (WebKit 326500).
            hoehe = '' if w_pt < 500 else f'(device-height: {h_pt}px) and '
            zeilen.append(
                f'\t\t<link rel="apple-touch-startup-image" href="%sveltekit.assets%/start/{name}" '
                f'media="(device-width: {w_pt}px) and {hoehe}'
                f'(-webkit-device-pixel-ratio: {dichte}) and (orientation: {lage}) and '
                f'(prefers-color-scheme: {farbschema})" />'
            )
    print('\n'.join(zeilen))


if __name__ == '__main__':
    main()
