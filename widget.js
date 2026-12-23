// GIGIOWETTER Widget fuer Scriptable: gross, mittel, klein und fuer den Sperrbildschirm
// Wird vom kleinen Lader-Skript in Scriptable geholt. Die Wetterdaten kommen aus derselben daten.js wie die Web-App,
// dadurch zeigt das Widget immer dieselben Werte wie GigioWetter.
// Widget-Parameter (lange auf das Widget druecken, "Widget bearbeiten"): modern (Vorgabe), klassisch, bauhaus oder kosmos.

const START = Date.now(), FRIST = START + 12000;   // Zeitbudget: iOS bricht zu lange Laeufe ab, dann bliebe das alte Bild stehen
const BASIS = "https://rmgsmart.github.io/wetter/";
const fm = FileManager.local(), dir = fm.documentsDirectory();
const datei = n => fm.joinPath(dir, "gigiowetter-" + n);
const FAMILIE = config.widgetFamily || "large";
const PARAM = String(args.widgetParameter || "").toLowerCase();
const LOOK = FAMILIE.startsWith("accessory") ? "modern" : /klass/.test(PARAM) ? "klassisch" : /kosmos|sowjet|retro|space|sputnik/.test(PARAM) ? "kosmos" : /bauhaus|dark|dunkel|gigio|fell/.test(PARAM) ? "bauhaus" : "modern";
const K = LOOK === "kosmos", B = LOOK === "bauhaus";   // fruehere Parameter "gigio" und "dark" zeigen Bauhaus, wie in der App; am Sperrbildschirm faerbt iOS selbst ein
const SPERR = FAMILIE.startsWith("accessory");

/* ---------- Browser-Ersatz, damit daten.js in Scriptable laeuft ---------- */
const SPEICHER = datei("speicher.json");
let speicher = {};
try { if (fm.fileExists(SPEICHER)) speicher = JSON.parse(fm.readString(SPEICHER)); } catch (e) {}
const localStorage = {
  getItem: k => Object.prototype.hasOwnProperty.call(speicher, k) ? speicher[k] : null,
  setItem: (k, v) => { speicher[k] = String(v); },
  removeItem: k => { delete speicher[k]; },
};
const sichern = () => { try { fm.writeString(SPEICHER, JSON.stringify(speicher)); } catch (e) {} };
const setTimeout = (f, ms) => Timer.schedule(Math.max(1, ms || 0), false, f);
const clearTimeout = t => { try { if (t && t.invalidate) t.invalidate(); } catch (e) {} };
// Abbrechen muss wirklich wirken, sonst haelt eine haengende Anfrage das ganze Widget auf
class AbortController {
  constructor() { const s = { aborted: false, f: [] }; s.addEventListener = (n, f) => s.f.push(f); this.signal = s; }
  abort() { if (this.signal.aborted) return; this.signal.aborted = true; this.signal.f.forEach(f => { try { f(); } catch (e) {} }); }
}
const warte = ms => new Promise(r => setTimeout(r, ms));
const warteBis = t => warte(Math.max(1, t - Date.now())).then(() => null);
const PROTOKOLL = [];                 // fuer die Diagnose beim Start in der Scriptable-App
async function fetch(url, opt = {}) {
  const host = url.split("/")[2] + (url.includes("nwp-v2") ? (url.includes("sund") ? " nwp Zusatz" : " nwp Kern") : url.includes("ensemble") ? " ensemble" : url.includes("nowcast") ? " nowcast" : "");
  const t0 = Date.now();
  try {
    const a = await fetch0(url, opt);
    PROTOKOLL.push(`${host}: ${a.status}, ${Date.now() - t0} ms`); return a;
  }
  catch (e) { PROTOKOLL.push(`${host}: FEHLER ${e}, ${Date.now() - t0} ms`); throw e; }
}
async function fetch0(url, opt) {
  const r = new Request(url);
  r.timeoutInterval = Math.max(3, Math.min(20, (FRIST + 2000 - Date.now()) / 1000));
  // GeoSphere lehnt Anfragen mit eigener Kennung ab (503), deshalb dort wie Safari auftreten.
  // Nominatim verlangt dagegen eine eindeutige Kennung.
  r.headers = url.includes("nominatim")
    ? { "User-Agent": "GigioWetter-Widget (Scriptable)", "Accept": "application/json" }
    : { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1", "Accept": "application/json, text/plain, */*", "Accept-Language": "de-AT,de;q=0.9" };
  const ab = opt.signal ? new Promise((_, nein) => opt.signal.addEventListener("abort", () => nein(new Error("abgebrochen")))) : null;
  const text = await (ab ? Promise.race([r.loadString(), ab]) : r.loadString());
  const status = r.response && r.response.statusCode ? r.response.statusCode : 200;
  return { ok: status >= 200 && status < 300, status, json: async () => JSON.parse(text), text: async () => text };
}
const navigator = { geolocation: { getCurrentPosition(ok, fehler) {
  try { Location.setAccuracyToKilometer(); } catch (e) {}          // das Modell rechnet mit 1 km, genauer muss es nicht sein (schneller, schont den Akku)
  Location.current().then(p => { PROTOKOLL.push(`Standort: ${p.latitude.toFixed(4)}, ${p.longitude.toFixed(4)}`); ok({ coords: { latitude: p.latitude, longitude: p.longitude } }); }, e => { PROTOKOLL.push(`Standort: FEHLER ${e}`); fehler && fehler({ code: 2 }); });
} } };
const window = { isSecureContext: true };

/* ---------- Daten holen ---------- */
// daten.js nur neu laden, wenn es eine neue Version gibt (kleine version.json), sonst die gespeicherte nehmen
async function holeDaten() {
  const pfad = datei("daten.js"), vpfad = datei("daten-version.txt");
  let v = globalThis.GIGIO_VERSION || null;
  if (!v) { try { const r = new Request(BASIS + "version.json?t=" + Date.now()); r.timeoutInterval = 6; v = (await r.loadJSON()).v; } catch (e) {} }
  if (v && fm.fileExists(pfad) && fm.fileExists(vpfad) && fm.readString(vpfad) === v) return fm.readString(pfad);
  try {
    const r = new Request(BASIS + "daten.js?v=" + (v || Date.now())); r.timeoutInterval = 12;
    const code = await r.loadString();
    if (r.response.statusCode === 200 && code.includes("const Wetter")) { fm.writeString(pfad, code); if (v) fm.writeString(vpfad, v); return code; }
  } catch (e) {}
  return fm.fileExists(pfad) ? fm.readString(pfad) : null;
}

// Laufen mehrere Widgets kurz hintereinander (Home-Bildschirm und Sperrbildschirm), teilen sie sich die Daten der letzten 10 Minuten
const LETZTE = datei("letzte.json");
let W = null, d = null, veraltet = false, gespeichert = null;
try { if (fm.fileExists(LETZTE)) gespeichert = JSON.parse(fm.readString(LETZTE)); } catch (e) {}
if (gespeichert && gespeichert._geholt && Date.now() - gespeichert._geholt < 10 * 60000 && config.runsInWidget) d = gespeichert;
else {
  try {
    const code = await holeDaten();
    if (code) {
      const Wetter = new Function("fetch", "localStorage", "navigator", "window", "setTimeout", "clearTimeout", "AbortController", code + "\nreturn Wetter;")
        (fetch, localStorage, navigator, window, setTimeout, clearTimeout, AbortController);
      W = Wetter;
      d = await Promise.race([Wetter.laden(null, { schnell: false, widget: true, frist: FRIST }), warteBis(FRIST + 3000)]);   // im Widget auf den echten Standort warten
      // Wien: genaue Vorhersage bis zur Frist abwarten, sonst bleibt die fuer 1010 Wien (oder die zuletzt geladene genaue)
      if (d && d.genau) { const g = await Promise.race([d.genau, warteBis(FRIST + 1000)]); if (g) d = g; else d.ersatz = d.ersatz || "wien"; }
      if (d && d.spaeter) await Promise.race([d.spaeter, warteBis(Math.min(FRIST + 2000, Date.now() + 2500))]);   // Messwerte, falls schnell genug
      if (d) { d._geholt = Date.now(); fm.writeString(LETZTE, JSON.stringify(d)); }
    }
  } catch (e) { console.log("Laden fehlgeschlagen: " + e); }
  if (!d && gespeichert && !W?.abgelaufen?.(gespeichert)) { d = gespeichert; veraltet = true; try { W?.nachziehen(d); } catch (e) {} }   // ohne Netz: vergangene Stunden weg, Temperatur und Satz passen zur Uhrzeit
}
sichern();

/* ---------- Schriften ---------- */
// Kosmos: blockige Plakatschriften, die auf jedem iPhone vorhanden sind (Futura Condensed ExtraBold, DIN Condensed, Avenir Next Condensed)
const kf = (name, s, ersatz) => { try { return new Font(name, s); } catch (e) { return ersatz; } };
const SF = K ? {
  lightRoundedSystemFont: s => kf("Futura-CondensedExtraBold", s * 1.12, Font.heavySystemFont(s)),
  boldRoundedSystemFont: s => kf("Futura-CondensedExtraBold", s * 1.08, Font.heavySystemFont(s)),
  semiboldRoundedSystemFont: s => kf("DINCondensed-Bold", s * 1.2, Font.boldSystemFont(s)),
  mediumRoundedSystemFont: s => kf("DINCondensed-Bold", s * 1.2, Font.boldSystemFont(s)),
  semiboldSystemFont: s => kf("DINCondensed-Bold", s * 1.2, Font.boldSystemFont(s)),
  boldSystemFont: s => kf("DINCondensed-Bold", s * 1.2, Font.boldSystemFont(s)),
  mediumSystemFont: s => kf("DINCondensed-Bold", s * 1.18, Font.boldSystemFont(s)),
  systemFont: s => kf("AvenirNextCondensed-DemiBold", s * .98, Font.mediumSystemFont(s)),
} : B ? {
  ...Object.fromEntries(["mediumRoundedSystemFont", "semiboldRoundedSystemFont", "boldRoundedSystemFont"].map(n => [n, s => Font.boldSystemFont(s)])), lightRoundedSystemFont: s => Font.heavySystemFont(s),
  semiboldSystemFont: s => Font.semiboldSystemFont(s), boldSystemFont: s => Font.boldSystemFont(s), mediumSystemFont: s => Font.mediumSystemFont(s), systemFont: s => Font.mediumSystemFont(s),
} : Font;

/* ---------- Farben und Symbole ---------- */
const farbe = (hex, a = 1) => new Color(hex, a);
const TINTE = B ? "#141311" : K ? "#f3e6c8" : "#ffffff";                 // Bauhaus: dunkle Schrift auf Papier
const WEISS = farbe(TINTE), SOFT = farbe(TINTE, B ? .72 : K ? .9 : .72), BLAU = farbe(B ? "#24505e" : K ? "#b5d6ff" : "#8fd6ff");
const WARN = farbe(B ? "#a8321c" : "#ffb340"), GELB = farbe(B ? "#a86a00" : "#ffd866"), ORANGE = farbe(B ? "#b9532f" : "#ffb070");
const TFARBE = [[-10, [90, 130, 255]], [0, [80, 190, 255]], [8, [70, 215, 190]], [15, [120, 220, 110]], [21, [250, 215, 70]], [27, [255, 160, 60]], [34, [255, 90, 80]]];
function tempFarbe(t) {
  let c = TFARBE[TFARBE.length - 1][1];
  if (t <= TFARBE[0][0]) c = TFARBE[0][1];
  else for (let i = 1; i < TFARBE.length; i++) if (t <= TFARBE[i][0]) {
    const [t0, c0] = TFARBE[i - 1], [t1, c1] = TFARBE[i], k = (t - t0) / (t1 - t0);
    c = c0.map((x, j) => Math.round(x + (c1[j] - x) * k)); break;
  }
  return farbe("#" + c.map(x => x.toString(16).padStart(2, "0")).join(""));
}
const SYM = {
  klar: ["sun.max.fill", "#ffcc33", "moon.stars.fill", "#ffe38a"], heiter: ["cloud.sun.fill", "#ffd866", "cloud.moon.fill", "#ffe9a8"],
  wolkig: ["cloud.sun.fill", "#ffffff", "cloud.moon.fill", "#ffffff"], bedeckt: ["cloud.fill", "#e6ecf2"], nebel: ["cloud.fog.fill", "#d0d8e0"],
  regen_leicht: ["cloud.drizzle.fill", "#8fd6ff"], regen: ["cloud.rain.fill", "#7ccbff"], regen_stark: ["cloud.heavyrain.fill", "#6cc4ff"],
  schneeregen: ["cloud.sleet.fill", "#bfe3ff"], schnee: ["cloud.snow.fill", "#ffffff"], gewitter: ["cloud.bolt.rain.fill", "#ffd60a"],
};
function symbol(stack, name, nacht, groesse) {
  const s = SYM[name] || SYM.wolkig, n = nacht && s[2];
  const sf = SFSymbol.named(n ? s[2] : s[0]) || SFSymbol.named("cloud.fill");
  sf.applyFont(Font.systemFont(groesse));
  const img = stack.addImage(sf.image);
  img.imageSize = new Size(groesse * 1.2, groesse * 1.2);
  img.tintColor = B ? farbe({ klar: "#c07a14", heiter: "#c07a14", gewitter: "#6f6a86" }[name] || (/regen|schnee/.test(name) ? "#2f5f6e" : "#7b725f")) : farbe(n ? s[3] : s[1]);
  return img;
}
// Himmel je Wetter wie in der App: Klassisch (Verlauf) und Modern (Verlauf mit Farbwolken)
function skyFor(ch, nacht) {
  if (!nacht) return ch;
  if (["sonnig", "heiter", "hitze", "frost"].includes(ch)) return "nacht-klar";
  if (["regen", "gewitter", "sturm"].includes(ch)) return "nacht-regen";
  if (ch === "schnee") return "nacht-schnee";
  return "nacht-trueb";
}
const KLASSISCH = { sonnig: ["#0a3a8c", "#2a6cc0"], heiter: ["#143c74", "#3a6aa4"], bewoelkt: ["#27323f", "#4a5866"], regen: ["#18222d", "#33424f"],
  gewitter: ["#15122a", "#352f50"], sturm: ["#172632", "#37505d"], hitze: ["#6e2010", "#ad541c"], schnee: ["#2c3c52", "#5f7390"], nebel: ["#30363c", "#5a6168"],
  frost: ["#123a5c", "#3d6d94"], "nacht-klar": ["#050a1c", "#1a2550"], "nacht-trueb": ["#10151c", "#2a323d"], "nacht-regen": ["#0b1119", "#212c39"], "nacht-schnee": ["#131d30", "#3c4b63"] };
// Modern als Plakat wie in der App: Flaeche und Kreis (ohne Linie, die stoert hinter den Tagen) (Farben je Wetter: Flaeche, Kreis, Muster, Akzent, Musterart)
const PLAKAT = { sonnig: ["#1d3fd1", "#ffc400", "#ff4a2a", "#ffc400", "voll"], heiter: ["#2b5fd9", "#ffd84d", "#f2efe6", "#ffd84d", "voll"],
  bewoelkt: ["#3b4250", "#c9ccd2", "#e9e4d8", "#e9e4d8", "voll"], regen: ["#12305e", "#5fa8ff", "#8fd0ff", "#8fd0ff", "streifen"],
  gewitter: ["#22123f", "#ffd400", "#ff3d7f", "#ffd400", "streifen"], sturm: ["#0f3b3d", "#e9e4d8", "#2fd1b0", "#2fd1b0", "schraeg"],
  hitze: ["#b8260f", "#ffd400", "#ff8a00", "#ffd400", "voll"], schnee: ["#2d4466", "#f4f1ea", "#ffffff", "#f4f1ea", "punkte"],
  nebel: ["#4a4f57", "#9aa0a8", "#c5c9cf", "#d9dce0", "baender"], frost: ["#0e4a7a", "#bfeeff", "#ffffff", "#bfeeff", "punkte"],
  "nacht-klar": ["#0b1030", "#f4efe0", "#3a4bd6", "#f4efe0", "voll"], "nacht-trueb": ["#15181f", "#5d6472", "#2b313c", "#c9ccd2", "baender"],
  "nacht-regen": ["#08162e", "#2f6fd0", "#5fa8ff", "#8fd0ff", "streifen"], "nacht-schnee": ["#141f38", "#e9eef7", "#ffffff", "#e9eef7", "punkte"] };
// Bauhaus wie in der App: Papier, grosse Form, zweite Form, dunkle Form
const BAUHAUS = { sonnig: ["#ddd2b6", "#d8962f", "#b9532f"], heiter: ["#ddd2b6", "#d0913a", "#c47a4c"], hitze: ["#ddd2b6", "#c9642c", "#9e3a22"], bewoelkt: ["#ddd2b6", "#c2a878", "#8c6f58"],
  regen: ["#ddd2b6", "#c49a57", "#2f5f6e"], gewitter: ["#ddd2b6", "#d0913a", "#7c2e26"], sturm: ["#ddd2b6", "#8f9a78", "#2f5f6e"], schnee: ["#e4ddca", "#a7b8b8", "#2f5f6e"], frost: ["#e4ddca", "#a7b8b8", "#2f5f6e"],
  nebel: ["#ddd2b6", "#c8bb9e", "#9d917b"], "nacht-klar": ["#ddd2b6", "#d0913a", "#2b3646"], "nacht-trueb": ["#ddd2b6", "#a39478", "#3c3a38"], "nacht-regen": ["#ddd2b6", "#a68a5c", "#2b4a56"], "nacht-schnee": ["#ddd2b6", "#9fb0b2", "#2b4a56"] };
const hex2 = n => Math.round(n).toString(16).padStart(2, "0");
const mischHex = (a, b, k) => "#" + [1, 3, 5].map(i => hex2(parseInt(a.substr(i, 2), 16) * (1 - k) + parseInt(b.substr(i, 2), 16) * k)).join("");
function plakatBild(sky, bw, bh) {
  const [f0, f1] = PLAKAT[sky] || PLAKAT.bewoelkt;
  const dc = new DrawContext(); dc.size = new Size(bw, bh); dc.opaque = true; dc.respectScreenScale = true;
  dc.setFillColor(farbe(f0)); dc.fillRect(new Rect(0, 0, bw, bh));
  const d0 = Math.max(bw, bh) * .78; dc.setFillColor(new Color(f1, .38)); dc.fillEllipse(new Rect(bw - d0 * .62, -d0 * .28, d0, d0));      // Kreis oben rechts
  // den Musterblock der App laesst das Widget weg: dahinter steht ueberall Schrift
  dc.setFillColor(new Color("#08090c", .5)); dc.fillRect(new Rect(0, 0, bw, bh));                                                  // etwas abdunkeln, damit die Schrift lesbar bleibt
  return dc.getImage();
}
// Formen im Kopf hinter der Schrift, deshalb mit Papier gemischt: dunkle Schrift bleibt ueberall lesbar
function bauhausBild(sky, bw, bh) {
  const [papier, c1, c2] = BAUHAUS[sky] || BAUHAUS.bewoelkt, dc = new DrawContext(); dc.size = new Size(bw, bh); dc.opaque = true; dc.respectScreenScale = true;
  const misch = (c, k) => farbe(mischHex(papier, c, k)), e = FAMILIE === "large" ? bw * .3 : bh * .62;
  dc.setFillColor(farbe(papier)); dc.fillRect(new Rect(0, 0, bw, bh));
  kreis(dc, 0, e * .7, e * .95, misch(c1, .5));                                                    // Halbkreis links
  const viertel = (x, y, r, w0, f) => { const p = new Path(); p.move(new Point(x, y)); for (let i = 0; i <= 24; i++) { const w = w0 + i * Math.PI / 48; p.addLine(new Point(x + Math.cos(w) * r, y + Math.sin(w) * r)); } p.closeSubpath(); dc.addPath(p); dc.setFillColor(f); dc.fillPath(); };
  viertel(bw * .52, 0, e, 0, misch(c2, .34)); viertel(bw, e, e * .8, Math.PI, misch(c1, .7));      // Viertelkreise rechts
  return dc.getImage();
}
// Kosmos wie in der App: Himmel als Raumfahrt-Plakat mit Strahlenkranz, Planet mit Gradnetz, rotem Stern und Sputnik auf seiner Bahn
// (Farben je Wetter: Himmel oben, Himmel unten, Strahlen, Planet, Gradnetz, Sterne)
const KOSMOS = { sonnig: ["#a3212a", "#e0782c", "#ffe2a0", "#f4cf6a", "#c8242b", 0], heiter: ["#a3212a", "#e0782c", "#ffe2a0", "#f4cf6a", "#c8242b", 0],
  hitze: ["#7d1418", "#d4492a", "#ffd278", "#f6b13d", "#8a1a1e", 0], bewoelkt: ["#39465d", "#858a91", "#ffffff", "#d9cfb8", "#6b7484", 0],
  nebel: ["#39465d", "#858a91", "#ffffff", "#d9cfb8", "#6b7484", 0], regen: ["#10224a", "#2c517d", "#96c3ff", "#c8242b", "#efe2c4", .25],
  sturm: ["#10224a", "#2c517d", "#96c3ff", "#c8242b", "#efe2c4", .25], gewitter: ["#1b0e22", "#5c1a24", "#ffc850", "#e3a83b", "#1a1d2e", .3],
  schnee: ["#234a7c", "#8db3d6", "#ffffff", "#f4f1e8", "#2a5a92", .4], frost: ["#234a7c", "#8db3d6", "#ffffff", "#f4f1e8", "#2a5a92", .4] };
const KOSMOS_NACHT = ["#0b1430", "#1d3466", "#e3a83b", "#efe2c4", "#8c8778", 1];
// Russo One (wie in der App) als nachgezeichnete Umrisse, weil Scriptable keine eigenen Schriften laden kann.
// Quelle: Russo One von Jovanny Lemonad, SIL Open Font License 1.1. Nur Grossbuchstaben, Ziffern und ein paar Zeichen.
const RUSSO = {"upm":1000,"cap":700,"g":{"A":[710,"M185 0H-10L255 700H455L720 0H525L480 125H230ZM275 255H435L355 490Z"],"B":[710,"M60 700H460Q558 700 604 656Q650 611 650 520Q650 460 624 422Q598 385 560 370Q641 348 670 262Q680 231 680 190Q680 92 634 46Q588 0 490 0H60ZM500 220Q500 280 440 280H240V140H440Q500 140 500 200ZM470 500Q470 560 410 560H240V420H410Q470 420 470 480Z"],"C":[620,"M600 10Q377 -10 230 -10Q132 -10 86 36Q40 82 40 180V500Q40 605 88 652Q135 700 240 700H600V560H280Q220 560 220 500V180Q220 157 234 144Q247 130 268 130Q289 130 314 130Q339 131 366 132Q393 133 420 134Q448 135 492 138Q535 141 600 145Z"],"D":[720,"M450 700Q563 700 622 642Q680 583 680 470V230Q680 117 622 58Q563 0 450 0H60V700ZM500 470Q500 560 410 560H240V140H410Q500 140 500 230Z"],"E":[635,"M615 0H60V700H615V560H240V425H535V285H240V140H615Z"],"F":[625,"M240 0H60V700H615V560H240V395H535V255H240Z"],"G":[700,"M660 15Q426 -10 230 -10Q132 -10 86 36Q40 82 40 180V500Q40 605 88 652Q135 700 240 700H600V560H280Q220 560 220 500V180Q220 157 234 144Q247 130 270 130Q385 130 480 135V280H350V400H660Z"],"H":[730,"M670 0H490V285H240V0H60V700H240V425H490V700H670Z"],"I":[420,"M390 0H30V140H120V560H30V700H390V560H300V140H390Z"],"J":[460,"M10 0V135Q88 130 170 130Q193 130 206 144Q220 157 220 180V560H90V700H400V180Q400 82 354 36Q308 -10 212 -10Q117 -10 10 0Z"],"K":[676,"M240 0H60V700H240V425H330L486 700H676L480 355L675 0H485L330 285H240Z"],"L":[615,"M240 140H605V0H60V700H240Z"],"M":[900,"M660 390 520 140H380L240 390V0H60V700H250L450 330L650 700H840V0H660Z"],"N":[730,"M670 0H480L240 420V0H60V700H250L490 280V700H670Z"],"O":[730,"M510 510Q510 570 450 570H280Q220 570 220 510V190Q220 130 280 130H450Q510 130 510 190ZM690 190Q690 85 642 38Q595 -10 490 -10H240Q135 -10 88 38Q40 85 40 190V510Q40 615 88 662Q135 710 240 710H490Q595 710 642 662Q690 615 690 510Z"],"P":[710,"M60 700H480Q585 700 632 652Q680 605 680 500V400Q680 295 632 248Q585 200 480 200H240V0H60ZM500 500Q500 560 440 560H240V340H440Q500 340 500 400Z"],"Q":[730,"M550 -160Q480 -170 416 -170Q352 -170 311 -129Q270 -88 270 -20V-10H240Q135 -10 88 38Q40 85 40 190V510Q40 615 88 662Q135 710 240 710H490Q595 710 642 662Q690 615 690 510V190Q690 85 642 38Q595 -10 490 -10H440V-20Q440 -35 450 -45Q460 -55 475 -55H550ZM510 510Q510 570 450 570H280Q220 570 220 510V190Q220 130 280 130H450Q510 130 510 190Z"],"R":[720,"M60 700H480Q585 700 632 652Q680 605 680 500V410Q680 327 652 281Q625 235 565 220L690 0H495L380 210H240V0H60ZM500 500Q500 560 440 560H240V350H440Q500 350 500 410Z"],"S":[670,"M39 145Q313 130 410 130Q433 130 446 144Q460 157 460 180V270H230Q125 270 78 318Q30 365 30 470V500Q30 605 78 652Q125 700 230 700H581V560H270Q210 560 210 500V480Q210 420 270 420H450Q548 420 594 374Q640 328 640 230V180Q640 82 594 36Q548 -10 450 -10Q399 -10 342 -8L250 -4Q148 1 39 10Z"],"T":[620,"M400 0H220V560H10V700H610V560H400Z"],"U":[750,"M510 700H690V190Q690 85 642 38Q595 -10 490 -10H260Q155 -10 108 38Q60 85 60 190V700H240V190Q240 130 300 130H450Q510 130 510 190Z"],"V":[710,"M355 210 525 700H720L455 0H255L-10 700H185Z"],"W":[980,"M570 700 690 250 795 700H990L800 0H610L490 435L370 0H180L-10 700H185L290 250L410 700Z"],"X":[660,"M465 700H665L440 350L670 0H470L330 220L190 0H-10L220 350L-5 700H194L330 480Z"],"Y":[670,"M-20 700H170L335 360L500 700H690L425 185V0H245V185Z"],"Z":[610,"M590 560 240 140H590V0H20V140L370 560H20V700H590Z"],"Ä":[710,"M0 0ZM185 0H-10L255 700H455L720 0H525L480 125H230ZM275 255H435L355 490ZM385 871H555V731H385ZM155 871H325V731H155Z"],"Ö":[730,"M40 0ZM510 510Q510 570 450 570H280Q220 570 220 510V190Q220 130 280 130H450Q510 130 510 190ZM690 190Q690 85 642 38Q595 -10 490 -10H240Q135 -10 88 38Q40 85 40 190V510Q40 615 88 662Q135 710 240 710H490Q595 710 642 662Q690 615 690 510ZM395 901H565V761H395ZM165 901H335V761H165Z"],"Ü":[750,"M60 0ZM510 700H690V190Q690 85 642 38Q595 -10 490 -10H260Q155 -10 108 38Q60 85 60 190V700H240V190Q240 130 300 130H450Q510 130 510 190ZM405 891H575V751H405ZM175 891H345V751H175Z"],"0":[670,"M450 510Q450 570 390 570H280Q220 570 220 510V190Q220 130 280 130H390Q450 130 450 190ZM630 190Q630 85 582 38Q535 -10 430 -10H240Q135 -10 88 38Q40 85 40 190V510Q40 615 88 662Q135 710 240 710H430Q535 710 582 662Q630 615 630 510Z"],"1":[405,"M165 0V545L50 505L0 620L185 700H345V0Z"],"2":[590,"M560 480Q560 395 488 333Q466 314 440 295L225 140H560V0H20V190L380 450V500Q380 560 320 560H40V700H360Q465 700 512 652Q560 605 560 500Z"],"3":[610,"M390 -10Q223 -10 20 10V145Q241 130 350 130Q373 130 386 144Q400 157 400 180V220Q400 280 340 280H130V420H320Q380 420 380 480V500Q380 560 320 560H30V700H370Q468 700 514 656Q560 611 560 520Q560 460 532 422Q505 385 460 370Q541 348 570 262Q580 231 580 190V180Q580 82 534 36Q488 -10 390 -10Z"],"4":[650,"M390 140H20V280L260 700H460L220 280H390V430H570V280H640V140H570V0H390Z"],"5":[600,"M390 -10Q223 -10 20 10V145Q241 130 350 130Q373 130 386 144Q400 157 400 180V230Q400 290 340 290H50V700H530V560H230V430H390Q488 430 534 386Q580 341 580 250V180Q580 82 534 36Q488 -10 390 -10Z"],"6":[630,"M230 710Q367 710 560 690V555Q505 558 466 560Q428 563 404 564Q379 566 355 568Q315 570 281 570Q220 570 220 520V430Q317 450 390 450H460Q528 450 569 409Q610 368 610 300V170Q610 79 564 34Q518 -10 420 -10H230Q132 -10 86 34Q40 79 40 170V520Q40 618 86 664Q132 710 230 710ZM340 310Q302 310 270 306Q239 302 220 300V190Q220 130 280 130H370Q430 130 430 190V275Q430 290 420 300Q410 310 395 310Z"],"7":[560,"M10 700H550V560L320 0H120L360 560H10Z"],"8":[670,"M270 280Q210 280 210 220V180Q210 157 224 144Q237 130 260 130H410Q433 130 446 144Q460 157 460 180V220Q460 280 400 280ZM290 570Q230 570 230 510V480Q230 420 290 420H380Q440 420 440 480V510Q440 570 380 570ZM640 180Q640 82 594 36Q548 -10 450 -10H220Q122 -10 76 36Q30 82 30 180V190Q30 266 68 316Q98 356 150 370Q105 385 78 422Q50 460 50 520V530Q50 621 96 666Q142 710 240 710H430Q528 710 574 666Q620 621 620 530V520Q620 460 592 422Q565 385 520 370Q601 348 630 262Q640 231 640 190Z"],"9":[630,"M70 145Q276 130 360 130Q383 130 396 144Q410 157 410 180V270Q313 250 240 250H170Q102 250 61 291Q20 332 20 400V530Q20 621 66 666Q112 710 210 710H400Q498 710 544 666Q590 621 590 530V180Q590 82 544 36Q498 -10 400 -10Q263 -10 70 10ZM290 390Q347 390 410 400V510Q410 570 350 570H260Q200 570 200 510V425Q200 410 210 400Q220 390 235 390Z"],"°":[390,"M370 465Q370 405 338 372Q305 340 245 340H145Q85 340 52 372Q20 405 20 465V585Q20 645 52 678Q85 710 145 710H245Q305 710 338 678Q370 645 370 585ZM250 585Q250 620 215 620H175Q140 620 140 585V465Q140 430 175 430H215Q250 430 250 465Z"],"-":[470,"M30 280V420H440V280Z"],":":[240,"M30 150H210V0H30ZM30 530H210V380H30Z"],"·":[300,"M60 425H240V275H60Z"],".":[240,"M30 150H210V0H30Z"],",":[240,"M30 150H210V10L140 -100H50L90 0H30Z"],"/":[470,"M0 0 300 700H470L180 0Z"],"%":[860,"M150 0 550 700H700L310 0ZM360 465Q360 405 328 372Q295 340 235 340H145Q85 340 52 372Q20 405 20 465V585Q20 645 52 678Q85 710 145 710H235Q295 710 328 678Q360 645 360 585ZM240 585Q240 620 205 620H175Q140 620 140 585V465Q140 430 175 430H205Q240 430 240 465ZM840 115Q840 55 808 22Q775 -10 715 -10H625Q565 -10 532 22Q500 55 500 115V235Q500 295 532 328Q565 360 625 360H715Q775 360 808 328Q840 295 840 235ZM720 235Q720 270 685 270H655Q620 270 620 235V115Q620 80 655 80H685Q720 80 720 115Z"]," ":[300,""],"(":[325,"M210 295Q210 31 335 -160L250 -230Q144 -132 87 4Q30 140 30 295Q30 450 87 586Q144 722 250 820L335 750Q210 559 210 295Z"],")":[325,"M115 295Q115 559 -10 750L75 820Q181 722 238 586Q295 450 295 295Q295 140 238 4Q181 -132 75 -230L-10 -160Q115 31 115 295Z"]}};
function russoBreite(txt, gr, abstand = 0) {
  let b = 0; for (const c of txt) { const g = RUSSO.g[c === "−" ? "-" : c] || RUSSO.g[" "]; b += g[0] * gr / RUSSO.upm + abstand; }
  return b - abstand;
}
// zeichnet txt mit der Grundlinie bei y; schraeg: Neigung wie skewX in CSS (0.21 = 12 Grad)
function russo(dc, txt, x, y, gr, farbeT, abstand = 0, schraeg = 0) {
  const k = gr / RUSSO.upm; let cx = x;
  for (const c of txt) {
    const g = RUSSO.g[c === "−" ? "-" : c] || RUSSO.g[" "];
    if (g[1]) {
      const p = new Path(), t = g[1].match(/[MLHVQZ]|-?\d+/g); let cmd = "", i = 0, px = 0, py = 0;
      const P = (gx, gy) => new Point(cx + gx * k + schraeg * gy * k, y - gy * k);
      while (i < t.length) {
        if (/[MLHVQZ]/.test(t[i])) { cmd = t[i++]; if (cmd === "Z") { p.closeSubpath(); continue; } }
        if (cmd === "M") { px = +t[i++]; py = +t[i++]; p.move(P(px, py)); cmd = "L"; }
        else if (cmd === "L") { px = +t[i++]; py = +t[i++]; p.addLine(P(px, py)); }
        else if (cmd === "H") { px = +t[i++]; p.addLine(P(px, py)); }
        else if (cmd === "V") { py = +t[i++]; p.addLine(P(px, py)); }
        else if (cmd === "Q") { const qx = +t[i++], qy = +t[i++]; px = +t[i++]; py = +t[i++]; p.addQuadCurve(P(px, py), P(qx, qy)); }
        else i++;
      }
      dc.addPath(p); dc.setFillColor(farbeT); dc.fillPath();
    }
    cx += g[0] * k + abstand;
  }
  return cx - x;
}
// Kopf des grossen Kosmos-Widgets wie in der App: Messingplakette mit Ort, grosse Zahl mit Versatzschatten, schraeges rotes Band, dunkle Plakette
function kosmosKopf(dc, sky, bw) {
  const CREME = farbe("#efe2c4"), SCHW = farbe("#1a1d2e"), x0 = 16;
  const hell = ["sonnig", "heiter", "hitze", "gewitter"].includes(sky);
  // Ort und Stand auf der Messingplakette
  // Uhrzeit statt "vor x min": das Widget ist ein festes Bild und bleibt so bis zur naechsten Aktualisierung stehen
  const stand = d.ersatz ? (d.ersatz === "alt" ? `GEOSPHERE ${d.geoStand.slice(11, 16)}` : d.ersatz === "wien" ? "DATEN 1010 WIEN" : "OPEN-METEO") : `STAND ${d.stand.slice(11, 16)}`;
  // Platz fuer zwei Ziffern reserviert; eine einstellige Zahl steht in der Mitte davon
  const tt = grad(jetztTemp()); let tg = 84; let tw = Math.max(russoBreite(tt, tg, -1.5), russoBreite("88°", tg, -1.5));
  if (tw > bw * .56) { tg *= bw * .56 / tw; tw = bw * .56; }
  const tx = x0 + (tw - russoBreite(tt, tg, -1.5)) / 2;   // einstellig: nur um die halbe Differenz nach rechts
  const ortT = String(d.ort || "").toUpperCase(), gr0 = 9.5, ab0 = .9;
  let bo = russoBreite(ortT, gr0, ab0) + 12 + russoBreite(stand, gr0, ab0), gr = gr0;
  const boMax = Math.min(bw * .62, bw - 14 - (x0 + tw + 14) - 30);   // die Plakette bleibt rechts neben der Temperatur
  if (bo > boMax) { gr = gr0 * boMax / bo * .97; bo = russoBreite(ortT, gr, ab0) + 12 + russoBreite(stand, gr, ab0); }
  const pw = bo + 30, py = 11, ph = 20, px = bw - pw - 14;   // Plakette rechts oben, darf ueber der Erde liegen
  const pl = new Path(); pl.addRoundedRect(new Rect(px, py + 1.5, pw, ph), 3, 3); dc.addPath(pl); dc.setFillColor(farbe("#6f5320")); dc.fillPath();
  for (let i = 0; i < 10; i++) { const r = new Path(); r.addRoundedRect(new Rect(px, py + ph * i / 10, pw, ph / 10 + .6), i === 0 || i === 9 ? 3 : 0, i === 0 || i === 9 ? 3 : 0); dc.addPath(r); dc.setFillColor(farbe(mischHex("#f0c766", "#c9932e", i / 9))); dc.fillPath(); }
  kreis(dc, px + 7, py + ph / 2, 1.8, farbe("#6f5320")); kreis(dc, px + pw - 7, py + ph / 2, 1.8, farbe("#6f5320"));
  const bl = py + ph / 2 + RUSSO.cap * gr / RUSSO.upm / 2;
  const wo = russo(dc, ortT, px + 15, bl, gr, SCHW, ab0);
  russo(dc, "·", px + 15 + wo + 3, bl, gr, farbe("#1a1d2e", .6), ab0);
  russo(dc, stand, px + 15 + wo + 12, bl, gr, farbe("#1a1d2e", .72), ab0);
  // Temperatur
  // Temperatur gross ganz oben links; bei langen Werten (z. B. -12°) kleiner, damit sie nicht in die Erde laeuft
  const tb = 14 + RUSSO.cap * tg / RUSSO.upm;
  russo(dc, tt, tx + 4, tb + 4, tg, hell ? SCHW : farbe("#c8242b"), -1.5);
  russo(dc, tt, tx, tb, tg, CREME, -1.5);
  // schraeges rotes Band mit der Wetterlage
  const lage = String(d.jetzt.text || "").toUpperCase(), bg = 14.5, bab = 1.1;
  let lb = russoBreite(lage, bg, bab), bgr = bg; if (lb > bw * .58) { bgr = bg * bw * .58 / lb; lb = bw * .58; }
  const by = tb + 7, bhh = 25, bwid = lb + 28, sk = bhh * .21;
  const band = (dx, dy, f) => { const q = new Path(); q.move(new Point(x0 + sk + dx, by + dy)); q.addLine(new Point(x0 + bwid + sk + dx, by + dy)); q.addLine(new Point(x0 + bwid + dx, by + bhh + dy)); q.addLine(new Point(x0 + dx, by + bhh + dy)); q.closeSubpath(); dc.addPath(q); dc.setFillColor(f); dc.fillPath(); };
  band(3, 3, SCHW); band(0, 0, farbe("#c8242b"));
  russo(dc, lage, x0 + 14 + sk * .3, by + bhh / 2 + RUSSO.cap * bgr / RUSSO.upm / 2, bgr, CREME, bab, .21);
  // dunkle Plakette: Hoechst- und Tiefstwert, Sonnenzeiten
  const h = d.heute, wert = `H: ${grad(h.max)}  T: ${grad(h.min)}`, sonne = `  ·  SONNE ${h.sonnenaufgang} BIS ${h.sonnenuntergang}`, pg = 10.5, pab = .8;
  const pwid = russoBreite(wert + sonne, pg, pab) + 22, pyy = by + bhh + 6, phh = 20;
  const r2 = new Path(); r2.addRect(new Rect(x0, pyy, pwid, phh)); dc.addPath(r2); dc.setFillColor(farbe("#0a0e20", .55)); dc.fillPath();
  const pbl = pyy + phh / 2 + RUSSO.cap * pg / RUSSO.upm / 2;
  const wv = russo(dc, wert, x0 + 10, pbl, pg, CREME, pab);
  russo(dc, sonne, x0 + 10 + wv + pab, pbl, pg, farbe("#efe2c4", .75), pab);
  return pyy + phh;
}
// Die Erde wie in der App: Kontinente aus Natural Earth (orthografisch, Europa und Afrika vorne), Wueste, Eis, Gradnetz,
// Schatten, Glanzlicht. Pfade bei Radius 100 um den Mittelpunkt, ganze Zahlen.
const ERDE = {"land":"M-45 -78 -46 -77 -46 -77 -45 -77ZM-47 -76 -46 -76 -47 -75ZM-65 -76 -77 -63 -84 -55 -85 -51 -86 -50 -85 -52 -86 -47 -90 -38 -85 -47 -83 -48 -82 -47 -81 -48 -78 -52 -80 -50 -77 -52 -78 -51 -77 -51 -76 -52 -76 -52 -75 -51 -75 -52 -74 -51 -72 -53 -72 -53 -70 -52 -69 -53 -68 -52 -70 -52 -71 -51 -71 -50 -66 -49 -65 -51 -67 -50 -67 -51 -67 -53 -65 -55 -64 -55 -64 -56 -64 -57 -68 -57 -63 -58 -62 -56 -61 -55 -57 -55 -55 -56 -55 -57 -54 -58 -54 -60 -53 -62 -52 -63 -48 -68 -51 -67 -52 -67 -51 -68 -48 -70 -48 -71 -46 -73 -46 -74 -46 -75 -52 -73 -55 -70 -57 -70 -58 -70 -61 -68 -63 -67 -60 -70 -57 -72 -56 -73 -53 -78 -53 -78 -49 -80 -47 -81 -44 -81 -44 -81 -43 -81 -43 -81 -43 -80 -39 -81 -40 -80 -39 -79 -36 -80 -34 -82 -38 -82 -35 -83 -36 -83 -34 -83 -34 -84 -33 -84 -30 -85 -37 -84 -34 -85 -35 -86 -34 -87 -32 -88 -32 -89 -33 -89 -31 -90 -21 -94 -22 -94 -21 -94 -19 -95 -12 -97 -6 -97 -1 -98 -4 -99 0 -99 -5 -99 -2 -100 -2 -100 -6 -100 -16 -99 -27 -96 -40 -92 -48 -88 -57 -82ZM-78 -51 -78 -52 -78 -51ZM-78 -52 -78 -52 -78 -52ZM-63 -55 -63 -57 -63 -54ZM-84 -55 -83 -55 -84 -55ZM-67 -51 -66 -51 -67 -52 -66 -53 -67 -53ZM-62 -46 -60 -49 -60 -49 -59 -50 -60 -52 -59 -52 -59 -52 -60 -52 -57 -54 -59 -54 -64 -52 -64 -51 -62 -48 -63 -48 -63 -48 -62 -48 -63 -47ZM-89 -38 -89 -38 -89 -39 -90 -38ZM-94 -35 -92 -39 -91 -41 -92 -40 -93 -36 -93 -36 -93 -36 -93 -36ZM-90 -36 -89 -37 -89 -38 -89 -38ZM-92 -34 -91 -34 -90 -36 -91 -36ZM-94 -34 -94 -35 -94 -34ZM-94 -34 -94 -34 -94 -34ZM-94 -33 -94 -33 -94 -34ZM-92 -38 -94 -28 -94 -26 -92 -36ZM-95 -32 -95 -31 -95 -32ZM-95 -30 -95 -31 -95 -30ZM-95 -30 -95 -30 -95 -30ZM-97 -23 -95 -30 -95 -30 -95 -30 -96 -29 -97 -26ZM-95 -24 -95 -26 -95 -27ZM-97 -23 -97 -23 -97 -23ZM-97 -23 -97 -23 -97 -22ZM-94 -20 -94 -18 -93 -20 -94 -25 -94 -22 -94 -24 -95 -23 -95 -20ZM-97 -22 -98 -21 -98 -19ZM-98 -19 -98 -19 -98 -18 -98 -17 -98 -18ZM-93 -17 -93 -16 -93 -17ZM-94 0 -94 -1 -94 -1 -95 0ZM-100 -3 -100 8 -99 15 -97 26 -95 32 -92 39 -88 48 -82 57 -78 63 -76 65 -78 60 -78 60 -74 62 -74 61 -74 61 -74 60 -74 59 -75 53 -74 50 -72 49 -72 47 -73 44 -75 42 -79 37 -82 34 -83 33 -84 31 -86 27 -87 28 -87 26 -89 25 -88 22 -89 18 -90 14 -93 10 -95 -2 -94 -1 -95 -3 -96 -3 -97 -7 -97 -11 -97 -10 -98 -10 -98 -8 -97 -13 -98 -12 -98 -13 -99 -12 -98 -17ZM-76 65 -76 65 -76 65ZM-34 -94 -34 -94 -33 -94ZM-35 -94 -34 -94 -35 -94ZM-35 -94 -37 -93 -35 -94ZM-22 -90 -19 -91 -18 -92 -20 -92 -21 -93 -23 -92 -24 -92 -22 -91ZM-17 -90 -16 -90 -16 -91 -18 -91 -18 -90ZM-21 -88 -19 -89 -21 -89 -18 -90 -20 -91 -21 -90 -22 -90 -23 -88ZM-30 -90 -33 -87 -31 -87 -29 -88 -26 -88 -25 -89 -27 -89 -25 -89 -25 -90 -23 -90 -23 -91 -24 -92 -25 -91 -25 -91 -26 -91 -28 -90 -26 -91 -28 -91ZM-18 -89 -18 -89 -17 -89 -17 -89ZM-16 -89 -16 -89 -17 -89ZM-25 -88 -26 -88 -26 -88ZM-16 -88 -18 -88 -19 -87 -18 -87ZM-24 -87 -22 -87 -21 -88 -23 -88ZM-30 -86 -26 -86 -26 -87 -27 -87 -27 -88 -27 -87 -30 -86 -30 -86ZM-20 -86 -19 -86 -18 -87 -19 -87ZM-21 -86 -20 -86 -21 -86ZM-26 -86 -24 -86 -24 -86 -25 -86ZM-34 -85 -33 -85 -32 -86 -33 -86ZM-18 -85 -15 -86 -19 -86 -20 -86 -20 -85ZM-27 -85 -26 -86 -27 -86 -30 -85ZM-25 -84 -22 -85 -21 -86 -25 -85 -26 -84 -27 -83 -26 -82 -25 -83ZM-17 -85 -18 -84 -20 -85 -21 -84 -20 -85 -23 -85 -24 -83 -20 -83 -18 -83 -18 -82 -13 -82 -12 -82 -12 -84 -13 -85 -13 -85 -14 -86 -16 -85 -16 -84 -17 -84ZM-28 -82 -30 -81 -30 -80 -28 -81ZM-41 -80 -44 -80 -44 -79 -45 -79 -44 -78 -45 -77 -44 -77ZM-39 -78 -38 -77 -37 -78 -37 -78ZM-38 -77 -41 -76 -42 -77 -43 -77 -43 -76 -43 -75 -43 -75 -45 -72 -46 -70 -44 -72 -45 -70 -44 -70 -40 -74 -39 -74 -41 -71 -38 -72 -38 -73 -36 -76 -35 -76 -33 -76 -31 -79 -32 -79 -30 -81 -31 -81 -28 -82 -30 -83 -28 -83 -28 -84 -32 -84 -32 -83 -33 -83 -34 -82 -34 -81 -34 -80 -34 -79 -36 -79ZM-18 -81 -20 -82 -21 -81 -21 -80 -22 -81 -23 -81 -24 -80 -23 -79 -24 -78 -27 -75 -29 -74 -29 -74 -30 -72 -30 -73 -31 -73 -32 -72 -30 -71 -35 -70 -37 -69 -40 -66 -42 -62 -42 -61 -41 -60 -42 -59 -41 -58 -38 -60 -38 -61 -36 -62 -33 -64 -30 -63 -26 -64 -23 -64 -19 -65 -21 -66 -20 -66 -19 -67 -19 -66 -18 -65 -18 -66 -18 -68 -18 -68 -17 -67 -17 -69 -15 -69 -15 -69 -15 -70 -14 -69 -14 -70 -13 -72 -13 -72 -11 -72 -10 -74 -8 -76 -9 -76 -6 -77 -6 -77 -9 -77 -8 -78 -8 -78 -9 -79 -7 -78 -7 -80 -9 -80 -11 -80 -12 -80 -12 -81 -13 -81 -13 -81 -14 -82 -17 -82ZM-18 -59 -22 -59 -22 -60 -23 -60 -24 -60 -23 -59 -24 -58 -25 -58 -24 -57 -25 -57 -23 -56 -20 -56 -18 -57 -18 -58ZM-20 -33 -19 -32 -16 -33 -12 -33 -11 -34 -12 -34 -11 -36 -12 -36 -14 -41 -14 -42 -13 -44 -15 -44 -13 -46 -15 -46 -17 -43 -17 -41 -16 -42 -17 -40 -16 -40 -15 -38 -16 -38 -17 -38 -17 -37 -17 -36 -18 -36 -18 -35 -16 -34ZM-20 -36 -18 -40 -18 -41 -19 -41 -22 -39 -22 -38 -23 -36 -22 -36ZM-2 -100 -1 -100 -2 -100ZM1 -100 2 -99 3 -100 1 -100 1 -100ZM-15 -99 -14 -99 -12 -99 -14 -99ZM5 -97 6 -97 7 -97 7 -97ZM18 -91 18 -92 17 -92 18 -91ZM21 -91 22 -90 23 -91 22 -91ZM21 -90 19 -91 18 -91 20 -90ZM51 -86 51 -86 51 -86ZM51 -86 51 -86 52 -85 51 -86ZM20 -84 19 -83 21 -82ZM15 -83 16 -82 18 -82 19 -82 18 -83ZM9 -76 10 -76 10 -77 10 -77 10 -77 9 -77ZM4 -74 4 -75 3 -75 2 -75 2 -74ZM0 -74 1 -72 1 -71 2 -70 2 -73 3 -73 2 -74ZM4 -73 3 -72 3 -72 4 -71 5 -72ZM20 -67 22 -67 24 -68 21 -69 19 -73 20 -75 19 -76 18 -72ZM75 -66 74 -67 72 -69 75 -66ZM-1 -40 0 -39 1 -40 0 -41ZM94 -33 93 -37 93 -36 93 -35ZM-4 -18 -4 -16 -3 -18 -3 -19ZM-5 -16 -5 -12 -4 -12 -3 -12 -3 -15 -4 -16ZM5 -11 1 -11 0 -10 4 -8ZM31 -10 28 -8 29 -7 29 -7 31 -8 30 -9ZM16 -7 16 -6 18 -6 20 -6 20 -7 17 -7ZM33 -93 34 -93 21 -97 27 -96 36 -93 28 -96 18 -98 10 -99 11 -99 4 -99 1 -99 4 -99 12 -96 14 -97 18 -95 18 -95 18 -95 21 -94 21 -93 23 -91 25 -91 27 -89 27 -89 29 -89 26 -88 26 -87 27 -87 28 -86 27 -86 27 -85 28 -84 27 -84 27 -84 27 -83 24 -85 23 -84 23 -84 21 -83 23 -82 24 -81 24 -80 25 -78 27 -78 26 -76 29 -75 28 -75 28 -74 28 -73 29 -73 26 -74 27 -73 28 -72 34 -69 35 -67 34 -67 32 -70 31 -70 26 -73 25 -73 26 -70 29 -69 31 -68 31 -68 26 -68 27 -67 27 -66 26 -66 25 -64 25 -64 24 -65 24 -65 22 -62 23 -61 22 -60 22 -61 21 -62 22 -62 21 -62 19 -62 21 -60 21 -59 20 -59 19 -58 20 -57 20 -56 18 -57 18 -56 19 -55 17 -55 16 -57 14 -58 18 -58 19 -59 19 -60 18 -61 12 -62 11 -62 10 -63 11 -63 9 -64 7 -63 6 -62 4 -61 2 -58 -1 -54 -6 -50 -6 -45 -4 -44 -3 -44 -1 -46 1 -40 2 -40 2 -41 4 -41 4 -45 5 -45 6 -47 4 -49 5 -51 7 -54 7 -55 7 -56 8 -56 10 -55 7 -52 8 -48 9 -47 14 -49 15 -48 14 -47 12 -47 10 -46 10 -45 11 -45 11 -43 11 -43 10 -44 9 -43 9 -42 9 -40 8 -39 8 -38 6 -39 2 -37 0 -38 -1 -37 -1 -38 -2 -38 -2 -40 -1 -41 -2 -42 -1 -43 -3 -42 -4 -40 -3 -38 -4 -37 -4 -37 -5 -37 -8 -36 -9 -34 -11 -33 -12 -32 -15 -31 -16 -32 -16 -30 -17 -30 -19 -30 -19 -29 -17 -28 -16 -25 -17 -22 -17 -21 -25 -23 -27 -22 -27 -18 -29 -15 -28 -14 -28 -11 -25 -11 -25 -9 -24 -9 -23 -10 -20 -9 -18 -11 -17 -11 -16 -13 -16 -14 -15 -16 -13 -17 -12 -18 -11 -20 -9 -20 -7 -19 -4 -21 -2 -21 -2 -19 0 -17 4 -14 6 -12 5 -10 6 -10 6 -12 7 -12 7 -13 6 -14 6 -15 8 -15 8 -14 9 -14 5 -17 5 -17 5 -17 4 -17 1 -21 0 -23 1 -24 2 -24 2 -23 2 -22 3 -23 4 -23 4 -21 5 -20 10 -17 10 -15 12 -12 13 -9 16 -8 15 -10 16 -10 15 -11 16 -11 16 -12 15 -13 15 -13 14 -15 14 -15 15 -15 16 -15 15 -16 17 -16 18 -16 19 -15 20 -17 22 -17 20 -20 21 -22 20 -24 21 -24 22 -27 23 -28 23 -27 26 -26 24 -25 26 -25 26 -24 27 -24 29 -26 29 -27 28 -26 27 -28 31 -30 30 -29 30 -28 30 -27 29 -26 36 -24 37 -22 36 -20 34 -20 29 -21 27 -20 25 -18 22 -18 22 -16 20 -16 19 -14 20 -14 19 -12 22 -10 23 -10 24 -9 25 -10 26 -10 27 -10 28 -10 30 -10 31 -12 33 -12 32 -11 33 -10 33 -8 32 -2 32 -1 30 -1 29 -1 29 -2 26 -1 25 0 21 -1 19 0 19 -1 16 -1 16 -2 14 -2 12 -1 12 0 12 1 11 3 6 1 5 0 1 -1 -2 -3 -3 -4 -2 -5 -2 -6 -2 -8 -1 -9 -2 -8 -2 -9 -3 -9 -6 -9 -8 -9 -9 -8 -15 -9 -20 -7 -23 -8 -25 -9 -27 -6 -30 -5 -31 -4 -32 -2 -32 0 -35 3 -38 3 -39 5 -40 5 -41 8 -43 9 -44 10 -45 11 -45 13 -44 15 -45 18 -46 21 -47 23 -48 23 -47 25 -47 28 -44 30 -41 37 -34 43 -27 43 -24 44 -17 43 -13 43 -10 46 -6 46 -5 47 -4 47 -4 48 -6 54 0 60 2 65 2 66 3 68 3 69 0 72 -1 75 0 77 4 81 5 86 9 89 9 90 9 91 11 92 20 90 26 87 31 84 32 82 32 82 36 79 37 77 36 75 36 75 45 68 46 66 47 62 45 59 46 57 45 56 45 56 47 50 50 48 58 37 62 27 62 22 53 28 52 29 50 27 51 27 50 26 44 22 42 19 41 18 39 13 37 11 37 10 34 7 30 1 33 4 34 1 34 3 35 3 37 5 39 9 41 9 42 11 42 13 46 15 47 18 49 19 49 22 51 26 53 25 54 23 58 21 59 19 62 16 62 15 65 12 65 11 66 10 66 9 68 7 67 5 68 4 68 1 67 -1 64 0 63 -1 63 -4 61 1 58 3 58 2 57 0 57 0 56 0 57 2 55 -1 53 -2 51 -5 52 -5 52 -6 53 -6 53 -6 56 -4 59 -3 61 -3 62 -5 63 -5 64 -3 69 -5 73 -8 75 -7 78 -6 78 -6 78 -5 80 -4 81 -7 84 1 86 2 89 9 90 10 91 4 89 -4 90 -7 90 -16 90 -18 91 -22 90 -23 91 -24 92 -22 93 -21 95 -16 96 -17 95 -20 96 -20 98 -14 100 -3 100 -9 99 -12 98 -11 97 -19 98 -17 98 -18 98 -17 98 -17 99 -16 98 -18 96 -29 94 -31 92 -38 93 -36 90 -44 84 -53 80 -60 74 -66 76 -64 75 -64 71 -69 74 -67 71 -70 72 -69 70 -71 62 -78 56 -83 47 -88 51 -86 48 -88 44 -89 47 -88 46 -88 48 -86ZM100 -3 100 -3 100 -3ZM99 -4 99 -1 100 0 100 3 100 -2ZM91 5 92 8 92 11 93 9 93 7ZM51 70 48 74 48 76 50 76 52 75 53 74 58 66 59 63 59 63 60 62 60 60 59 59 56 63 54 65 52 67 50 68Z","wueste":"M5 -10 6 -10 7 -13 5 -12ZM13 -9 16 -8 15 -10 16 -10 15 -11 16 -11 16 -12 15 -13 15 -13 11 -13 12 -12ZM-22 -10 -20 -9 -19 -10ZM1 -11 0 -10 4 -8 5 -11ZM-23 -10 -25 -9 -24 -9ZM31 -10 28 -8 29 -7 29 -7 31 -8 30 -9ZM16 -7 16 -6 18 -6 20 -6 20 -7 17 -7ZM23 -10 24 -9 25 -10 26 -10 27 -10 28 -10 30 -10 31 -12 33 -12 32 -11 33 -10 33 -8 32 -2 32 -1 30 -1 29 -1 29 -2 26 -1 25 0 21 -1 19 0 19 -1 16 -1 16 -2 14 -2 12 -1 12 0 12 1 11 3 6 1 5 0 1 -1 -2 -3 -3 -4 -2 -5 -2 -6 -2 -8 -1 -9 -2 -8 -2 -9 -3 -9 -6 -9 -8 -9 -9 -8 -15 -9 -20 -7 -23 -8 -25 -9 -27 -6 -30 -5 -31 -4 -32 -2 -32 0 -35 3 -38 3 -39 5 -40 5 -41 8 -43 9 -44 10 -45 11 -45 13 -44 15 -45 18 -46 22 -20 23 13 22 41 18 40 16 40 14 39 13 37 11 37 10 34 7 30 1 33 4 34 1 34 3 35 3 37 5 39 9 41 9 42 11 42 13 46 15 47 17 63 14 65 12 68 7 67 5 68 4 68 2 68 0 67 -1 64 0 63 -3 63 -4 61 1 58 3 58 2 57 0 57 0 56 0 57 2 55 -1 53 -2 51 -5 52 -5 52 -6 53 -6 53 -6 56 -4 59 -3 61 -3 62 -5 63 -5 64 -3 66 -4 63 -15 38 -14 20 -13 19 -12 22 -10Z","eis":"M-25 -89 -27 -89 -25 -89 -25 -90 -23 -90 -23 -91 -24 -92 -25 -91 -25 -91 -26 -91 -28 -90 -26 -91 -30 -90 -31 -88 -33 -87 -31 -87 -29 -88ZM-26 -88 -25 -88 -26 -88ZM-31 -89 -33 -88 -33 -87ZM-34 -87 -34 -87 -34 -87ZM-30 -86 -26 -86 -26 -87 -27 -87 -27 -88 -27 -87 -30 -86 -30 -86ZM-25 -86 -26 -86 -24 -86ZM-34 -85 -32 -86 -33 -86ZM-26 -86 -28 -86 -30 -85 -27 -85ZM-36 -85 -34 -85 -34 -86 -35 -86ZM-25 -85 -27 -84 -26 -82 -25 -83 -25 -84 -24 -85 -21 -86ZM-33 -84 -30 -85 -32 -85 -34 -84 -36 -85 -37 -82 -35 -83 -36 -83 -34 -83 -34 -84ZM-30 -81 -30 -80 -29 -81 -28 -82ZM-34 -82 -37 -81 -37 -80 -36 -80ZM-31 -79 -32 -79 -30 -81 -31 -81 -28 -82 -30 -83 -28 -83 -28 -84 -32 -84 -32 -83 -33 -83 -34 -81 -34 -80 -36 -79 -37 -77 -37 -74 -36 -76 -35 -76ZM-37 -78 -37 -78 -37 -78 -37 -78ZM-30 -90 -18 -96 -6 -97 -1 -98 -10 -98 -19 -96 -26 -93ZM-22 -91 -22 -90 -18 -92 -20 -92 -21 -93 -23 -92 -24 -92ZM-16 -90 -18 -91 -18 -90 -17 -90ZM-21 -90 -22 -90 -23 -88 -20 -89 -19 -89 -21 -89 -18 -90 -20 -91 -21 -90ZM-18 -89 -17 -89 -17 -89ZM-16 -89 -16 -89 -17 -89ZM-16 -88 -18 -88 -19 -87ZM-24 -87 -22 -87 -21 -88 -23 -88ZM-18 -87 -19 -87 -20 -86 -19 -86ZM-20 -86 -20 -86 -21 -86 -20 -86ZM-20 -85 -18 -85 -15 -86 -19 -86 -20 -86ZM-23 -84 -24 -83 -23 -82 -22 -83 -20 -83 -18 -83 -18 -82 -13 -82 -12 -83 -12 -84 -13 -85 -13 -85 -14 -86 -16 -85 -16 -84 -17 -84 -17 -85 -18 -84 -20 -85 -21 -84 -20 -85 -22 -85ZM4 -75 3 -75 2 -75 4 -74 4 -74ZM-23 -79 -27 -75 -29 -74 -29 -74 -30 -72 -30 -73 -32 -72 -32 -72 -30 -71 -34 -70 -28 -65 -26 -64 -23 -64 -19 -65 -21 -66 -20 -66 -19 -67 -19 -66 -18 -65 -18 -66 -18 -68 -18 -68 -17 -67 -17 -69 -15 -69 -15 -69 -15 -70 -14 -69 -14 -70 -13 -72 -13 -72 -11 -72 -10 -74 -8 -76 -9 -76 -6 -77 -6 -77 -9 -77 -8 -78 -8 -78 -10 -79 -7 -78 -7 -80 -10 -81 -12 -80 -12 -80 -12 -81 -13 -81 -13 -81 -14 -82 -17 -82 -18 -81 -21 -82 -21 -80 -22 -81 -24 -80ZM1 -74 1 -74 0 -74 0 -74 1 -72 1 -71 2 -70 2 -70 2 -73 3 -73ZM7 -97 5 -97 7 -97ZM18 -92 18 -92 17 -92 18 -91ZM22 -91 21 -91 23 -91ZM20 -90 21 -90 18 -91 18 -90ZM12 -96 14 -97 18 -95 18 -95 18 -95 21 -94 21 -93 23 -91 25 -91 27 -89 27 -89 29 -89 26 -88 26 -87 27 -87 28 -86 27 -86 27 -85 28 -84 27 -84 27 -84 27 -83 24 -85 23 -84 23 -84 21 -83 23 -82 24 -81 24 -80 25 -78 27 -78 26 -76 29 -75 28 -75 28 -74 28 -73 29 -73 26 -74 27 -73 28 -72 33 -70 36 -73 37 -78 37 -81 35 -85 31 -90 24 -94 14 -97 6 -98ZM19 -83 21 -82 20 -84ZM18 -82 19 -82 19 -83 15 -83 16 -82ZM9 -76 10 -76 10 -77 10 -77 10 -77ZM4 -73 3 -72 3 -72 4 -71 5 -72ZM19 -76 18 -72 18 -72 18 -70 19 -70 20 -68 22 -67 23 -68 21 -69 19 -73 20 -75ZM28 -72 26 -73 25 -72 26 -70 29 -69 31 -68 31 -68 26 -68 27 -67 27 -66 26 -66 25 -64 25 -64 24 -65 24 -65 23 -63 29 -66 30 -67 33 -69ZM19 -62 20 -62 21 -62 21 -62ZM9 -64 7 -63 6 -62 4 -61 2 -59 9 -59 17 -61 12 -62 11 -62 10 -63 11 -63Z","schatten":"M98 -20 92 -38 83 -56 71 -71 56 -83 38 -92 20 -98 0 -100 -20 -98 -38 -92 -55 -84 -70 -70 -84 -55 -92 -38 -98 -20 -100 0 -98 20 -94 34 -88 47 -80 60 -71 71 -60 80 -47 88 -34 94 -19 98 -30 86 -38 72 -43 56 -45 40 -44 24 -39 8 -32 -6 -21 -21 -8 -31 6 -39 22 -43 38 -45 54 -43 70 -39 84 -31Z","netz":"M11 -99 6 -96 0 -85M-7 -100 -4 -96 0 -85M-27 -96 -21 -97 -14 -95 0 -85M-51 -86 -40 -91 -27 -92 -14 -90 0 -85M-80 -61 -65 -74 -46 -84 -24 -87 0 -85M-100 -6 -97 -22 -91 -37 -81 -51 -69 -63 -54 -72 -37 -79 -19 -84 0 -85M-85 52 -93 35 -95 16 -93 0 -88 -17 -79 -33 -67 -48 -53 -61 -36 -72 -18 -80 0 -85M-56 83 -66 74 -73 62 -77 48 -79 33 -77 15 -73 -2 -66 -20 -56 -37 -44 -52 -30 -66 -15 -77 0 -85M-31 95 -40 89 -47 78 -52 63 -53 45 -49 9 -37 -28 -20 -61 -10 -74 0 -85M-11 99 -15 96 -18 86 -21 52 -19 15 -15 -23 -8 -58 0 -85M7 100 10 96 12 87 14 52 13 16 10 -23 5 -58 0 -85M27 96 35 91 42 80 46 66 47 47 43 11 33 -27 18 -60 0 -85M51 86 61 78 68 66 73 52 74 35 73 18 69 0 62 -18 52 -35 41 -51 28 -65 14 -76 0 -85M80 61 89 42 93 20 91 3 86 -14 77 -31 66 -46 52 -59 35 -71 18 -79 0 -85M100 6 100 2 98 -15 92 -31 83 -46 71 -59 56 -69 38 -78 19 -83 0 -85M85 -52 70 -69 50 -81 26 -86 0 -85M56 -83 44 -88 30 -91 16 -90 0 -85M31 -95 24 -96 16 -94 0 -85M-55 83 -54 84 -52 86 -50 87 -47 88 -45 89 -42 90 -40 91 -37 92 -35 92 -32 93 -29 94 -26 95 -24 95 -21 96 -18 96 -15 97 -12 97 -9 97 -6 97 -2 97 1 97 4 97 7 97 10 97 13 97 16 96 19 96 22 96 25 95 28 94 30 94 33 93 36 92 38 91 41 90 44 89 46 88 48 87 50 86 52 85 54 84 55 83M-81 59 -80 60 -78 62 -76 64 -75 66 -73 67 -70 69 -68 71 -66 72 -63 74 -61 75 -58 76 -55 78 -52 79 -49 80 -46 81 -43 82 -39 83 -36 84 -32 85 -29 86 -25 86 -22 87 -18 87 -14 88 -10 88 -7 88 -3 88 1 88 4 88 8 88 12 88 16 88 19 87 23 87 27 86 30 85 34 85 37 84 41 83 44 82 47 81 50 80 53 78 56 77 59 76 62 74 64 73 67 72 69 70 71 68 73 67 75 65 77 63 79 61 80 60 81 59M-95 30 -95 31 -94 33 -93 36 -92 38 -90 40 -89 42 -87 44 -85 46 -83 48 -81 50 -79 52 -76 53 -73 55 -71 57 -68 58 -65 60 -61 61 -58 63 -55 64 -51 65 -48 66 -44 68 -40 68 -36 69 -32 70 -28 71 -24 72 -20 72 -16 72 -12 73 -8 73 -3 73 1 73 5 73 9 73 13 73 18 72 22 72 26 71 30 71 34 70 38 69 42 68 45 67 49 66 53 65 56 64 59 62 63 61 66 59 69 58 72 56 74 54 77 53 80 51 82 49 84 47 86 45 88 43 90 41 91 39 92 37 94 35 94 32 95 30M-100 0 -100 0 -100 3 -100 5 -99 7 -98 10 -97 12 -96 14 -95 16 -94 18 -92 21 -90 23 -88 25 -86 27 -84 29 -81 31 -79 33 -76 34 -73 36 -70 38 -67 39 -64 41 -60 42 -57 44 -53 45 -49 46 -45 47 -41 48 -37 49 -33 50 -29 51 -25 51 -21 52 -16 52 -12 52 -8 53 -3 53 1 53 5 53 10 53 14 52 18 52 22 52 27 51 31 50 35 50 39 49 43 48 47 47 51 46 54 44 58 43 62 42 65 40 68 39 71 37 74 35 77 34 80 32 82 30 85 28 87 26 89 24 91 22 93 20 94 18 96 15 97 13 98 11 99 9 99 6 100 4 100 2 100 0M-95 -30 -95 -30 -96 -28 -96 -26 -96 -24 -96 -22 -96 -19 -96 -17 -96 -15 -95 -13 -94 -10 -93 -8 -92 -6 -90 -4 -89 -2 -87 0 -85 2 -83 4 -81 6 -79 8 -76 10 -73 11 -71 13 -68 14 -65 16 -61 18 -58 19 -55 20 -51 21 -48 23 -44 24 -40 25 -36 26 -32 26 -28 27 -24 28 -20 28 -16 28 -12 29 -8 29 -3 29 1 29 5 29 9 29 13 29 18 28 22 28 26 27 30 27 34 26 38 25 42 24 45 23 49 22 53 21 56 20 59 18 63 17 66 15 69 14 72 12 74 11 77 9 80 7 82 5 84 3 86 1 88 -1 90 -3 91 -5 92 -7 94 -9 94 -11 95 -14 96 -16 96 -18 96 -20 96 -22 96 -25 96 -27 96 -29 95 -30M-81 -59 -82 -58 -83 -56 -84 -54 -85 -52 -85 -50 -86 -48 -86 -46 -86 -44 -86 -42 -86 -40 -86 -38 -86 -36 -85 -34 -84 -32 -83 -30 -82 -28 -81 -26 -80 -24 -78 -23 -76 -21 -75 -19 -73 -17 -70 -16 -68 -14 -66 -12 -63 -11 -61 -10 -58 -8 -55 -7 -52 -6 -49 -4 -46 -3 -43 -2 -39 -2 -36 -1 -32 0 -29 1 -25 1 -22 2 -18 2 -14 3 -10 3 -7 3 -3 3 1 3 4 3 8 3 12 3 16 3 19 2 23 2 27 1 30 0 34 0 37 -1 41 -2 44 -3 47 -4 50 -5 53 -6 56 -8 59 -9 62 -10 64 -12 67 -13 69 -15 71 -16 73 -18 75 -20 77 -22 79 -23 80 -25 82 -27 83 -29 84 -31 85 -33 85 -35 86 -37 86 -39 86 -41 86 -43 86 -45 86 -47 86 -49 85 -51 84 -53 83 -55 82 -56 81 -58 81 -59M-55 -83 -56 -82 -58 -81 -60 -80 -62 -78 -63 -77 -64 -76 -66 -74 -67 -72 -68 -71 -68 -69 -69 -68 -70 -66 -70 -64 -70 -63 -71 -61 -71 -60 -71 -58 -70 -56 -70 -55 -70 -53 -69 -52 -68 -50 -67 -48 -66 -47 -65 -45 -64 -44 -62 -42 -61 -41 -59 -40 -58 -38 -56 -37 -54 -36 -52 -34 -50 -33 -47 -32 -45 -31 -42 -30 -40 -29 -37 -28 -35 -27 -32 -26 -29 -26 -26 -25 -24 -25 -21 -24 -18 -24 -15 -23 -12 -23 -9 -23 -6 -23 -2 -22 1 -22 4 -22 7 -23 10 -23 13 -23 16 -23 19 -24 22 -24 25 -25 28 -25 30 -26 33 -27 36 -28 38 -28 41 -29 44 -30 46 -31 48 -32 50 -34 52 -35 54 -36 56 -37 58 -39 60 -40 62 -42 63 -43 64 -44 66 -46 67 -47 68 -49 68 -50 69 -52 70 -54 70 -55 70 -57 71 -59 71 -60 71 -62 70 -64 70 -65 70 -67 69 -68 68 -70 67 -72 66 -73 65 -75 64 -76 62 -78 61 -79 59 -80 58 -82 56 -83 55 -83M10 -99 8 -100 6 -100 4 -100 2 -100 0 -100 -3 -100 -5 -100 -7 -100 -9 -99 -11 -99 -13 -99 -15 -99 -18 -98 -20 -98 -22 -97 -23 -97 -25 -96 -27 -96 -29 -95 -31 -94 -32 -94 -34 -93 -36 -92 -37 -91 -38 -90 -40 -89 -41 -88 -42 -87 -44 -86 -44 -85 -45 -84 -46 -83 -47 -82 -48 -81 -48 -80 -49 -79 -49 -78 -50 -77 -50 -76 -50 -74 -50 -73 -50 -72 -50 -71 -50 -70 -49 -69 -49 -67 -48 -66 -48 -65 -47 -64 -46 -63 -45 -62 -44 -61 -43 -60 -42 -59 -41 -58 -39 -57 -38 -56 -36 -55 -35 -54 -33 -54 -32 -53 -30 -52 -28 -52 -26 -51 -25 -50 -23 -50 -21 -49 -19 -49 -17 -48 -15 -48 -12 -48 -10 -48 -8 -47 -6 -47 -4 -47 -2 -47 0 -47 3 -47 5 -47 7 -47 9 -47 11 -48 13 -48 15 -48 18 -49 20 -49 22 -50 23 -50 25 -51 27 -51 29 -52 31 -52 32 -53 34 -54 36 -55 37 -56 38 -56 40 -57 41 -58 42 -59 44 -60 44 -61 45 -62 46 -64 47 -64 48 -66 48 -67 49 -68 49 -69 50 -70 50 -71 50 -72 50 -74 50 -75 50 -76 50 -77 49 -78 49 -79 48 -80 48 -82 47 -83 46 -84 45 -85 44 -86 43 -87 42 -88 41 -89 39 -90 38 -91 36 -92 35 -92 33 -93 32 -94 30 -95 28 -95 26 -96 25 -96 23 -97 21 -98 19 -98 17 -98 15 -99 12 -99 10 -99M5 -95 4 -95 3 -96 2 -96 1 -96 0 -96 -1 -96 -2 -96 -4 -95 -5 -95 -6 -95 -7 -95 -8 -95 -9 -95 -10 -94 -11 -94 -12 -94 -13 -94 -14 -93 -15 -93 -16 -93 -17 -92 -18 -92 -18 -92 -19 -91 -20 -91 -21 -90 -21 -90 -22 -89 -22 -89 -23 -88 -24 -88 -24 -87 -24 -86 -25 -86 -25 -85 -25 -85 -26 -84 -26 -84 -26 -83 -26 -82 -26 -82 -26 -81 -26 -81 -26 -80 -25 -79 -25 -79 -25 -78 -25 -78 -24 -77 -24 -76 -23 -76 -23 -75 -22 -75 -22 -74 -21 -74 -20 -73 -20 -73 -19 -72 -18 -72 -17 -72 -16 -71 -16 -71 -15 -71 -14 -70 -13 -70 -12 -70 -11 -69 -10 -69 -9 -69 -8 -69 -6 -69 -5 -68 -4 -68 -3 -68 -2 -68 -1 -68 0 -68 1 -68 2 -68 4 -68 5 -68 6 -68 7 -69 8 -69 9 -69 10 -69 11 -70 12 -70 13 -70 14 -70 15 -71 16 -71 17 -71 18 -72 18 -72 19 -73 20 -73 21 -74 21 -74 22 -75 22 -75 23 -76 24 -76 24 -77 24 -77 25 -78 25 -78 25 -79 26 -80 26 -80 26 -81 26 -81 26 -82 26 -83 26 -83 26 -84 25 -84 25 -85 25 -86 25 -86 24 -87 24 -87 23 -88 23 -88 22 -89 22 -89 21 -90 20 -90 20 -91 19 -91 18 -92 17 -92 16 -92 16 -93 15 -93 14 -94 13 -94 12 -94 11 -94 10 -95 9 -95 8 -95 6 -95 5 -95"};
function geoPfad(txt, cx, cy, k, schliessen = true) {
  const p = new Path();
  for (const teil of txt.split("M")) {
    if (!teil) continue;
    const z = /Z$/.test(teil), n = teil.replace("Z", "").trim().split(" ").map(Number);
    for (let i = 0; i + 1 < n.length; i += 2) { const pt = new Point(cx + n[i] * k, cy + n[i + 1] * k); i ? p.addLine(pt) : p.move(pt); }
    if (z && schliessen) p.closeSubpath();
  }
  return p;
}
function wolkeK(dc, x, y, k, f) { dc.setFillColor(f); dc.fillEllipse(new Rect(x - 18 * k, y - 9 * k, 36 * k, 18 * k)); kreis(dc, x - 6 * k, y - 6 * k, 8 * k, f); kreis(dc, x + 6 * k, y - 8 * k, 10 * k, f); }
function erdeMalen(dc, sky, cx, cy, r, pa = 1) {
  const k = r / 100, q = r / 86, P = (X, Y) => [cx + (X - 302) * q, cy + (Y - 150) * q];   // Zusaetze in den Koordinaten der App (Erde bei 302/150, Radius 86)
  const nacht = sky.startsWith("nacht"), schnee = ["schnee", "frost", "nacht-schnee"].includes(sky);
  const fuell = (pfad, f) => { dc.addPath(pfad); dc.setFillColor(f); dc.fillPath(); };
  // Sonne hinter der Erde
  if (sky === "sonnig") { const [x, y] = P(366, 226); kreis(dc, x, y, 60 * q, farbe("#f4cf6a", pa)); kreis(dc, x, y, 46 * q, farbe("#f8db86", pa)); }
  if (sky === "heiter") { const [x, y] = P(372, 222); kreis(dc, x, y, 44 * q, farbe("#f4cf6a", pa)); }
  if (sky === "hitze") { kreis(dc, cx, cy, 114 * q, farbe("#f6b13d", pa)); kreis(dc, cx, cy, 100 * q, farbe("#f8c25a", pa)); }
  // Erde
  const [oz, la, wu] = sky === "hitze" ? ["#c46a26", "#e3b25a", "#f4cf6a"] : sky === "nebel" ? ["#6f8a9a", "#a9b294", "#c9b48a"] : schnee ? ["#3a7ca5", "#e9e4d6", "#e9e4d6"] : ["#3a7ca5", "#56733c", "#d9a441"];
  kreis(dc, cx, cy, r * 1.05, new Color("#9fd0e6", .35 * pa));
  kreis(dc, cx, cy, r, farbe(oz, pa));
  fuell(geoPfad(ERDE.land, cx, cy, k), farbe(la, pa));
  fuell(geoPfad(ERDE.wueste, cx, cy, k), farbe(wu, pa));
  fuell(geoPfad(ERDE.eis, cx, cy, k), farbe("#efe9dc", pa));
  dc.addPath(geoPfad(ERDE.netz, cx, cy, k, false)); dc.setStrokeColor(new Color("#efe2c4", .3 * pa)); dc.setLineWidth(.7); dc.strokePath();
  fuell(geoPfad(ERDE.schatten, cx, cy, k), new Color("#0a1a33", .28 * pa));
  const gl = new Path(); for (let i = 0; i <= 12; i++) { const w = (215 + i * 3.4) * Math.PI / 180, pt = new Point(cx + Math.cos(w) * r * .86, cy + Math.sin(w) * r * .86); i ? gl.addLine(pt) : gl.move(pt); }
  dc.addPath(gl); dc.setStrokeColor(new Color("#ffffff", .35 * pa)); dc.setLineWidth(r * .07); dc.strokePath();
  if (nacht) { const n = new Path(); for (let i = 0; i <= 24; i++) { const w = -Math.PI / 2 + i * Math.PI / 24; const pt = new Point(cx + Math.cos(w) * r, cy + Math.sin(w) * r); i ? n.addLine(pt) : n.move(pt); }
    for (let i = 24; i >= 0; i--) { const w = -Math.PI / 2 + i * Math.PI / 24; n.addLine(new Point(cx + Math.cos(w) * r * .55, cy + Math.sin(w) * r)); } n.closeSubpath(); fuell(n, new Color("#050a1e", .62 * pa)); }
  if (schnee) { const c = new Path(); c.move(new Point(cx - .74 * r, cy - .67 * r)); c.addQuadCurve(new Point(cx + .74 * r, cy - .67 * r), new Point(cx, cy - 1.28 * r)); c.addQuadCurve(new Point(cx - .74 * r, cy - .67 * r), new Point(cx, cy - .86 * r)); c.closeSubpath(); fuell(c, farbe("#ffffff", pa)); }
  dc.addPath((() => { const c = new Path(); c.addEllipse(new Rect(cx - r, cy - r, 2 * r, 2 * r)); return c; })()); dc.setStrokeColor(new Color("#efe2c4", .55 * pa)); dc.setLineWidth(1.5); dc.strokePath();
  // Wetter rund um die Erde
  const W = farbe(nacht ? "#8f97ab" : "#efe2c4", pa), w = (X, Y, s) => { const [x, y] = P(X, Y); wolkeK(dc, x, y, s * q, W); };
  const strich = (pkte, f, b) => { const s = new Path(); pkte.forEach(([X, Y], i) => { const [x, y] = P(X, Y); i ? s.addLine(new Point(x, y)) : s.move(new Point(x, y)); }); dc.addPath(s); dc.setStrokeColor(f); dc.setLineWidth(b * q); dc.strokePath(); };
  if (sky === "heiter") w(244, 206, 2.4);
  if (sky === "bewoelkt" || sky === "nacht-trueb") { if (sky === "bewoelkt") { strich([[196, 120], [250, 106], [302, 104], [356, 112], [404, 128]], farbe("#efe2c4", .85 * pa), 12); strich([[204, 176], [260, 160], [312, 158], [362, 166], [410, 184]], farbe("#efe2c4", .85 * pa), 12); } w(372, 84, 2.1); w(222, 222, 1.9); }
  if (sky === "regen" || sky === "nacht-regen") { w(254, 102, 3); w(352, 90, 2.4); [[222, 140], [260, 152], [298, 140], [336, 156], [374, 144], [242, 188], [318, 194], [356, 198]].forEach(([X, Y]) => strich([[X, Y], [X - 10, Y + 24]], farbe("#96c3ff", pa), 5)); }
  if (sky === "gewitter") { w(292, 90, 3.4); const b = new Path(); [[300, 104], [276, 164], [302, 164], [284, 224], [332, 146], [306, 146], [322, 104]].forEach(([X, Y], i) => { const [x, y] = P(X, Y); i ? b.addLine(new Point(x, y)) : b.move(new Point(x, y)); }); b.closeSubpath(); fuell(b, farbe("#f4cf6a", pa)); }
  if (sky === "sturm") { const sp = []; for (let i = 0; i < 40; i++) { const t = i * .32, rr = 4 + i * 1.15; sp.push([302 + Math.cos(t) * rr, 150 + Math.sin(t) * rr]); } strich(sp, farbe("#efe2c4", .9 * pa), 7); }
  if (sky === "nebel") [[196, 164, 210], [226, 194, 180], [206, 224, 200]].forEach(([X, Y, B]) => strich([[X, Y + 7], [X + B, Y + 7]], new Color("#e6e2d6", .72 * pa), 14));
  if (schnee) [[206, 62], [380, 96], [212, 236], [372, 244], [296, 30]].forEach(([X, Y]) => { strich([[X, Y - 7], [X, Y + 7]], farbe("#ffffff", pa), 3); strich([[X - 6, Y - 3.5], [X + 6, Y + 3.5]], farbe("#ffffff", pa), 3); strich([[X + 6, Y - 3.5], [X - 6, Y + 3.5]], farbe("#ffffff", pa), 3); });
  // Mond; im grossen Widget links neben der Erde, frei von Plakette und Satz
  if (sky === "nacht-klar") { const [x, y] = FAMILIE === "large" ? P(196, 140) : P(214, 244); kreis(dc, x, y, 22 * q, farbe("#efe2c4", pa)); kreis(dc, x - 6 * q, y - 5 * q, 4 * q, farbe("#cfc4a8", pa)); kreis(dc, x + 7 * q, y + 7 * q, 3 * q, farbe("#cfc4a8", pa)); }
  if (sky === "hitze") [[296, 300], [336, 318]].forEach(([X, Y]) => strich([[X, Y], [X + 9, Y - 6], [X + 18, Y], [X + 27, Y + 6], [X + 36, Y], [X + 45, Y - 6], [X + 54, Y]], farbe("#ffd278", pa), 4));
}
let KOPF_ENDE = 0;
function kosmosBild(sky, bw, bh) {
  const [h0, h1, ray, pl, netz, sterne] = KOSMOS[sky] || KOSMOS_NACHT;
  const dc = new DrawContext(); dc.size = new Size(bw, bh); dc.opaque = true; dc.respectScreenScale = true;
  // Verlauf, nach unten etwas dunkler (dort stehen die Tage); in einem Zug gemalt, damit keine Streifen entstehen
  const N = 60; for (let i = 0; i < N; i++) { const k = i / (N - 1); dc.setFillColor(farbe(mischHex(mischHex(h0, h1, k), "#05081a", Math.max(0, k - .35) * .45))); dc.fillRect(new Rect(0, bh * i / N, bw, bh / N + 1)); }
  // Planet zwischen Temperatur und Sonnenzeiten, damit keine Schrift darauf liegt; im kleinen Widget oben rechts in der Ecke
  const r = FAMILIE === "small" ? bw * .2 : FAMILIE === "large" ? bw * .165 : bw * .1, cx = FAMILIE === "small" ? bw * .86 : FAMILIE === "large" ? bw * .78 : bw * .515,
        cy = FAMILIE === "small" ? bh * .14 : FAMILIE === "medium" ? bh * .3 : bw * .22;   // gross: Planet endet ueber dem Wettersatz
  const pa = FAMILIE === "large" ? 1 : .6;   // im kleinen und mittleren Widget liegt Schrift ueber dem Planeten: dort gedaempft
  // Strahlenkranz aus dem Planeten
  const R = Math.hypot(bw, bh) * 1.1;
  for (let a = 0; a < 360; a += 12) {
    const p = new Path(), w1 = a * Math.PI / 180, w2 = (a + 4) * Math.PI / 180;
    p.move(new Point(cx, cy)); p.addLine(new Point(cx + Math.cos(w1) * R, cy + Math.sin(w1) * R)); p.addLine(new Point(cx + Math.cos(w2) * R, cy + Math.sin(w2) * R)); p.closeSubpath();
    dc.addPath(p); dc.setFillColor(new Color(ray, sky.startsWith("nacht") ? .08 : .14)); dc.fillPath();
  }
  // Sterne (nachts deutlich, bei Regen und Schnee nur angedeutet)
  if (sterne) { const st = [[.06,.08],[.3,.05],[.47,.16],[.12,.33],[.55,.42],[.9,.55],[.2,.62],[.7,.72],[.4,.86],[.93,.9],[.62,.06],[.82,.38]];
    st.forEach(([x, y], i) => kreis(dc, x * bw, y * bh, i % 3 ? 1 : 1.6, new Color("#efe2c4", sterne * .9))); }
  erdeMalen(dc, sky, cx, cy, r, pa);
  if (FAMILIE === "large") KOPF_ENDE = kosmosKopf(dc, sky, bw);
  return dc.getImage();
}
// Groesse der Widgets in Punkten je iPhone-Breite (fuer das Hintergrundbild und die Grafik)
function masse() {
  let b = 393; try { b = Device.screenSize().width; } catch (e) {}
  const breit = b >= 440 ? 372 : b >= 428 ? 364 : b >= 414 ? 360 : b >= 402 ? 344 : b >= 390 ? 338 : 329;
  const klein = b >= 440 ? 174 : b >= 428 ? 170 : b >= 414 ? 169 : b >= 402 ? 162 : b >= 390 ? 158 : 155;
  return { breit, hoch: Math.round(breit * 1.05), klein };
}
async function hintergrund(w) {
  const sky = skyFor(d.charakter, d.nacht), m = masse();
  const [bw, bh] = FAMILIE === "small" ? [m.klein, m.klein] : FAMILIE === "medium" ? [m.breit, m.klein] : [m.breit, m.hoch];
  if (LOOK === "modern") { w.backgroundImage = plakatBild(sky, bw, bh); return; }
  if (K) { w.backgroundImage = kosmosBild(sky, bw, bh); return; }
  if (B) { w.backgroundImage = bauhausBild(sky, bw, bh); return; }
  const [a, b] = KLASSISCH[sky] || KLASSISCH.bewoelkt;
  const g = new LinearGradient(); g.colors = [farbe(a), farbe(b)]; g.locations = [0, 1]; g.startPoint = new Point(0, 0); g.endPoint = new Point(0, 1); w.backgroundGradient = g;
}
// Farbton eines Tages wie in der App: Regen blau, Sonne gelb, Wolken grau
function tagesTon(t) {
  if (t.symbol === "gewitter") return ["#a078ff", .5];
  if (t.symbol === "schnee" && t.regen >= .3) return ["#5c7ab0", .46];
  const p = t.regen_prozent != null ? t.regen_prozent / 100 : 1, erwartet = t.regen * p;
  if (p >= .4 && erwartet >= .5) return ["#4092ff", .2 + .35 * Math.min(1, erwartet / 6)];
  const mi = x => +x.slice(0, 2) * 60 + +x.slice(3, 5), licht = Math.max(1, (mi(t.sonnenuntergang) - mi(t.sonnenaufgang)) / 60), anteil = Math.min(1, (t.sonne_h || 0) / licht);
  if (anteil >= .25) return ["#ffc43c", .12 + .36 * anteil];
  return t.symbol === "nebel" ? ["#b0b6bc", .3] : ["#788492", .3 - .2 * anteil / .25];
}
// Niederschlagsrisiko in Worten, wie in der App
const risikoWort = p => p == null ? "" : p >= 80 ? "sehr hoch" : p >= 50 ? "hoch" : p >= 20 ? "mittel" : "gering";
// Kurztext: kommt in den naechsten 3 Stunden etwas, minutengenau aus dem Nowcast, sonst der erste Satz der Zusammenfassung
function kurzText() {
  const n = d.nowcast;
  if (n && n.regnet && n.text) return n.text + (n.summe >= .1 ? `, ${de(n.summe)} mm in 3 Stunden` : "");
  return ((d.heute && d.heute.satz) || "").split(/(?<=\.)\s+/)[0].replace(/\.$/, "");
}
const de = x => String(x).replace(".", ",");
const grad = x => String(Math.round(x)).replace("-", "−") + "°";     // echtes Minuszeichen wie in der App

/* ---------- Bausteine ---------- */
function text(stack, s, font, color = WEISS, opt = {}) {
  const t = stack.addText(String(s));
  t.font = font; t.textColor = color;
  if (K) { t.shadowColor = new Color("#05081a", .7); t.shadowRadius = 2; t.shadowOffset = new Point(0, 1); }
  if (opt.zeilen) t.lineLimit = opt.zeilen;
  if (opt.skala) t.minimumScaleFactor = opt.skala;
  if (opt.rechts) t.rightAlignText();
  if (opt.mitte) t.centerAlignText();
  return t;
}
function info(stack, sf, wert, farbeSym) {
  const z = stack.addStack(); z.layoutHorizontally(); z.centerAlignContent();
  const s = SFSymbol.named(sf); s.applyFont(Font.systemFont(13));
  const i = z.addImage(s.image); i.imageSize = new Size(15, 15); i.tintColor = farbeSym || SOFT;
  z.addSpacer(5);
  text(z, wert, SF.mediumRoundedSystemFont(13.5), WEISS, { zeilen: 1, skala: .7 });
}
function plakatTemp(t) {                   // Kosmos: roter Versatzschatten wie auf dem Plakat
  if (K && t) { t.shadowColor = farbe("#c8242b"); t.shadowRadius = 0; t.shadowOffset = new Point(3, 3); }
  return t;
}
function tempBox(stack, t) {
  const b = stack.addStack(); b.size = new Size(52, 22); b.cornerRadius = K ? 2 : B ? 0 : 7; b.backgroundColor = tempFarbe(t); b.centerAlignContent();
  b.addSpacer(); const tt = text(b, grad(t), K ? kf("Futura-CondensedExtraBold", 17, Font.boldSystemFont(16)) : SF.semiboldRoundedSystemFont(17), farbe("#10202a")); if (K) tt.shadowColor = new Color("#000000", 0); b.addSpacer();
}


/* ---------- 24-Stunden-Grafik wie in der App ---------- */
// Breite des grossen Widgets je nach iPhone (Punkte), davon geht der Rand ab
function inhaltBreite() {
  let b = 393; try { b = Device.screenSize().width; } catch (e) {}
  const widget = b >= 440 ? 372 : b >= 428 ? 364 : b >= 414 ? 360 : b >= 402 ? 344 : b >= 390 ? 338 : 329;
  return widget - 32;
}
const BOEFARBE = b => B ? (b >= 80 ? "#9e1f16" : b >= 60 ? "#b9532f" : b >= 40 ? "#8f5a00" : null) : b >= 80 ? "#ff5e57" : b >= 60 ? "#ff9f43" : b >= 40 ? "#ffd24d" : null;
function kreis(dc, x, y, r, c) { const p = new Path(); p.addEllipse(new Rect(x - r, y - r, 2 * r, 2 * r)); dc.addPath(p); dc.setFillColor(c); dc.fillPath(); }
function linie(dc, x1, y1, x2, y2, c, bw) { const p = new Path(); p.move(new Point(x1, y1)); p.addLine(new Point(x2, y2)); dc.addPath(p); dc.setStrokeColor(c); dc.setLineWidth(bw); dc.strokePath(); }
function wolke(dc, x, y, s, c) {      // Wolke mit Mittelpunkt x, y und Breite etwa 2 s
  kreis(dc, x - .48 * s, y + .12 * s, .42 * s, c); kreis(dc, x + .05 * s, y - .18 * s, .55 * s, c); kreis(dc, x + .55 * s, y + .14 * s, .38 * s, c);
  const p = new Path(); p.addRoundedRect(new Rect(x - .9 * s, y + .05 * s, 1.83 * s, .48 * s), .24 * s, .24 * s); dc.addPath(p); dc.setFillColor(c); dc.fillPath();
}
function sonne(dc, x, y, r) {
  const c = farbe(B ? "#d0913a" : "#ffc933");
  for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; linie(dc, x + Math.cos(a) * (r + 2), y + Math.sin(a) * (r + 2), x + Math.cos(a) * (r + 4.2), y + Math.sin(a) * (r + 4.2), c, 1.5); }
  kreis(dc, x, y, r, c);
}
function mond(dc, x, y, r) {
  const p = new Path(); p.move(new Point(x + .2 * r, y - r));
  p.addCurve(new Point(x + .2 * r, y + r), new Point(x - 1.25 * r, y - r), new Point(x - 1.25 * r, y + r));
  p.addCurve(new Point(x + .2 * r, y - r), new Point(x - .45 * r, y + .7 * r), new Point(x - .45 * r, y - .7 * r));
  dc.addPath(p); dc.setFillColor(farbe(B ? "#c07a14" : "#ffe38a")); dc.fillPath();
}
function flocke(dc, x, y, r) {                // Schneeflocke mit sechs Armen
  [90, 30, 150].forEach(g => { const a = g * Math.PI / 180, dx = Math.cos(a) * r, dy = Math.sin(a) * r; linie(dc, x - dx, y - dy, x + dx, y + dy, B ? BLAU : WEISS, 1.3); });
}
// Symbol einmal in eigenes Bild zeichnen, dann beliebig gross einsetzen
const SYMBILD = {};
function symbolBild(sym, nacht) {
  const key = sym + (nacht ? "n" : "t");
  if (!SYMBILD[key]) { const d2 = new DrawContext(); d2.size = new Size(32, 32); d2.opaque = false; d2.respectScreenScale = true; zeichneSymbol(d2, sym, nacht, 16, 16); SYMBILD[key] = d2.getImage(); }
  return SYMBILD[key];
}
function zeichneSymbol(dc, sym, nacht, x, y) {      // Symbol etwa 26 Punkte breit, Mitte x, y
  const W1 = farbe(B ? "#a39a86" : "#f3f6fb"), W2 = farbe(B ? "#7b725f" : "#c6d0dc");
  const himmel = (dx, dy, r) => nacht ? mond(dc, x + dx, y + dy, r) : sonne(dc, x + dx, y + dy, r);
  const nass = sym.startsWith("regen") || sym === "schneeregen" || sym === "schnee" || sym === "gewitter" || sym === "nebel";
  if (sym === "klar") return himmel(0, 0, nacht ? 7.5 : 5.5);
  if (sym === "heiter") { himmel(4, -3, nacht ? 5.5 : 4); return wolke(dc, x - 2, y + 2.5, 7, W1); }
  if (sym === "wolkig") { himmel(5, -4, nacht ? 4.5 : 3.5); wolke(dc, x - 1, y + 2, 8, W1); return; }
  const dy = nass ? -3 : 0;
  wolke(dc, x + 3.5, y - 3.5 + dy, 6, W2);
  wolke(dc, x - 1, y + 1 + dy, 8, sym === "gewitter" ? farbe("#a99fd6") : W1);
  if (sym.startsWith("regen") || sym === "schneeregen") {
    const n = sym === "regen_leicht" ? 1 : sym === "regen_stark" ? 3 : 2, xs = [[0], [-3, 3], [-5, 0, 5]][n - 1];
    xs.forEach(o => linie(dc, x + o + 1, y + 6.5, x + o - .5, y + 10.5, farbe(B ? "#2f5f6e" : "#49b6ff"), 1.8));
    if (sym === "schneeregen") flocke(dc, x + 5, y + 9.5, 2.6);
  }
  if (sym === "schnee") { flocke(dc, x - 4, y + 9.5, 2.8); flocke(dc, x + 4, y + 9.5, 2.8); }
  if (sym === "nebel") { linie(dc, x - 7, y + 8, x + 7, y + 8, W2, 1.6); linie(dc, x - 5, y + 11, x + 5, y + 11, W2, 1.6); }
  if (sym === "gewitter") {
    const p = new Path(); [[1, 5], [-2.5, 9.5], [0, 9.5], [-1.5, 13.5], [3.5, 8], [1, 8], [2.5, 5]].forEach(([a, b], k) => k ? p.addLine(new Point(x + a, y + b)) : p.move(new Point(x + a, y + b)));
    p.closeSubpath(); dc.addPath(p); dc.setFillColor(farbe("#ffd60a")); dc.fillPath();
  }
}
function pfeil(dc, x, y, grad, c) {          // Pfeil in Windrichtung (wohin der Wind weht)
  const a = (grad + 180 - 90) * Math.PI / 180, l = 4.5, dx = Math.cos(a), dy = Math.sin(a);
  linie(dc, x - dx * l, y - dy * l, x + dx * l, y + dy * l, c, 1.5);
  linie(dc, x + dx * l, y + dy * l, x + dx * l - Math.cos(a - .6) * 3.5, y + dy * l - Math.sin(a - .6) * 3.5, c, 1.5);
  linie(dc, x + dx * l, y + dy * l, x + dx * l - Math.cos(a + .6) * 3.5, y + dy * l - Math.sin(a + .6) * 3.5, c, 1.5);
}
function verlauf(alle, W, H) {
  let st = alle;
  // Gleich breite Spalten alle 3 Stunden, symmetrisch ueber die ganze Breite; die Kurve nutzt dieselbe Einteilung
  const SP = 3, n = Math.min(8, Math.floor((st.length - 1) / SP) + 1), zelle = W / n, x = i => zelle * (i / SP + .5), schritt = zelle / SP;
  const yZeit = 1, ySym = 34, yTxt = 44, yT0 = 63, yT1 = 72, yBoe = H - 15;
  const dc = new DrawContext(); dc.size = new Size(W, H); dc.opaque = false; dc.respectScreenScale = true;
  // Glasflaeche mit gleichmaessigem Rand (ohne hellere Kante oben, die wirkte wie eine Linie)
  dc.setFillColor(K ? farbe("#0a0e20", .6) : B ? farbe("#f4eee0", .8) : farbe("#ffffff", .08)); dc.fillRect(new Rect(0, 0, W, H));
  const rand = new Path(); rand.addRoundedRect(new Rect(.5, .5, W - 1, H - 1), K ? 4 : B ? 0 : 14, K ? 4 : B ? 0 : 14); dc.addPath(rand); dc.setStrokeColor(K ? farbe("#efe2c4", .55) : B ? farbe(TINTE, .5) : farbe("#ffffff", .16)); dc.setLineWidth(K ? 1.4 : 1); dc.strokePath();
  // Beschriftete Spalten: jetzt und dann alle 3 Stunden
  const zeig = []; for (let k = 0; k < n; k++) zeig.push(k * SP);
  st = st.slice(0, (n - 1) * SP + 1);
  // Regen ganz dezent unter der Kurve
  st.forEach((s, i) => { if (s.regen < .05) return; const h = Math.max(1.5, Math.min(1, s.regen / 3) * 9); dc.setFillColor(farbe(B ? "#2f5f6e" : "#6cc4ff", .5)); dc.fillRect(new Rect(x(i) - schritt * .35, yT1 + 4 - h, schritt * .7, h)); });
  // Temperaturkurve, weich
  const t = st.map(s => s.temp), lo = Math.min(...t), hi = Math.max(...t), sp = Math.max(hi - lo, 3), mitte = (lo + hi) / 2;
  const y = v => (yT0 + yT1) / 2 - (v - mitte) / sp * (yT1 - yT0);
  const P = st.map((s, i) => [x(i), y(t[i])]);
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
    const p = new Path(); p.move(new Point(p1[0], p1[1]));
    p.addCurve(new Point(p2[0], p2[1]), new Point(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6), new Point(p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6));
    dc.addPath(p); dc.setStrokeColor(tempFarbe((t[i] + t[i + 1]) / 2)); dc.setLineWidth(2.2); dc.strokePath();
  }
  // Spalten: Uhrzeit, Symbol, Temperatur, Boeen
  zeig.forEach(i => {
    const s = st[i], h = +s.zeit.slice(11, 13), cx = x(i);
    dc.setTextAlignedCenter();
    dc.setFont(Font.semiboldSystemFont(12.5)); dc.setTextColor(SOFT); dc.drawTextInRect(i === 0 ? "Jetzt" : String(h), new Rect(cx - 20, yZeit, 40, 16));
    const k = 1.15; dc.drawImageInRect(symbolBild(s.symbol, s.nacht), new Rect(cx - 16 * k, ySym - 4 - 16 * k, 32 * k, 32 * k));
    dc.setFont(Font.semiboldRoundedSystemFont(16)); dc.setTextColor(WEISS); dc.drawTextInRect(grad(s.temp), new Rect(cx - 20, yTxt, 40, 19));
    kreis(dc, cx, P[i][1], 2.2, tempFarbe(s.temp));
    const bf = BOEFARBE(s.boe), c = bf ? farbe(bf) : K ? farbe(TINTE, .88) : B ? farbe(TINTE, .7) : farbe("#ffffff", .62);
    pfeil(dc, cx - 8, yBoe + 7, s.richtung || 0, c);
    dc.setFont(bf ? Font.boldSystemFont(12.5) : Font.mediumSystemFont(12.5)); dc.setTextColor(c); dc.setTextAlignedLeft();
    dc.drawTextInRect(String(s.boe), new Rect(cx - 1, yBoe - 1, 26, 15));
  });
  return dc.getImage();
}

/* ---------- Widget ---------- */
const w = new ListWidget();
w.url = BASIS;
w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
w.spacing = 0;

function ortZeile(stack, groesse) {
  const z = stack.addStack(); z.layoutHorizontally(); z.centerAlignContent();
  const pin = SFSymbol.named("location.fill"); pin.applyFont(Font.systemFont(groesse - 5));
  const pi = z.addImage(pin.image); pi.imageSize = new Size(groesse - 5, groesse - 5); pi.tintColor = SOFT; z.addSpacer(4);
  text(z, d.ort, SF.semiboldRoundedSystemFont(groesse), WEISS, { zeilen: 1, skala: .7 });
}
function standZeile(stack, groesse = 13.5) {
  const alter = Math.round((Date.now() - new Date(d.stand).getTime()) / 60000);
  if (d.ersatz) info(stack, "exclamationmark.triangle.fill", d.ersatz === "alt" ? `GeoSphere ${d.geoStand.slice(11, 16)}` : d.ersatz === "wien" ? "1010 Wien" : "Open-Meteo", WARN);
  else info(stack, "clock", `Stand ${d.stand.slice(11, 16)}`, veraltet || alter > 45 ? WARN : WEISS);
}
const jetztTemp = () => { const m = d.messung && Date.now() - new Date(d.messung.zeit).getTime() < 60 * 60000 ? d.messung : null; return m ? m.temp : d.jetzt.temp; };
function grafik(stack) {
  const ab = Date.now() - 30 * 60000, st = (d.stunden || []).filter(x => new Date(x.zeit).getTime() >= ab).slice(0, 25);
  if (st.length <= 3) return false;
  const gh = 92;
  const gs = stack.addStack(); gs.size = new Size(0, gh); gs.cornerRadius = K ? 4 : B ? 0 : 14;    // volle Breite, das Bild fuellt den Rahmen
  gs.backgroundImage = verlauf(st, inhaltBreite() + 8, gh); gs.addSpacer();
  return true;
}

function gross() {
  const j = d.jetzt, h = d.heute;
  w.setPadding(12, 16, K ? 14 : 8, 16);
  if (K) { w.addSpacer(Math.max(0, KOPF_ENDE - 12 + 6)); }                 // Kosmos: der Kopf ist ins Hintergrundbild gezeichnet
  else {
  // Kopf: Ort, Temperatur, Symbol, Sonne
  const kopf = w.addStack(); kopf.layoutHorizontally(); kopf.topAlignContent();
  const links = kopf.addStack(); links.layoutVertically();
  ortZeile(links, 16);
  const tempZ = links.addStack(); tempZ.layoutHorizontally(); tempZ.centerAlignContent();
  plakatTemp(text(tempZ, grad(jetztTemp()), SF.lightRoundedSystemFont(46)));
  tempZ.addSpacer(8);
  const symS = tempZ.addStack(); symS.layoutVertically();
  symbol(symS, j.symbol, d.nacht, 26);
  text(symS, j.text, SF.mediumSystemFont(13), SOFT, { zeilen: 1, skala: .7 });
  kopf.addSpacer();
  const rechts = kopf.addStack(); rechts.layoutVertically(); rechts.spacing = 3;
  rechts.addSpacer(2);
  info(rechts, "sunrise.fill", h.sonnenaufgang, GELB);
  info(rechts, "sunset.fill", h.sonnenuntergang, ORANGE);
  standZeile(rechts);
  w.addSpacer(3);
  }
  // Zusammenfassung wie in der App (der Nowcast steckt schon drin), ohne den Satz zur Temperatur (steht in den Kaestchen)
  const teile = (h.satz || "").split(/(?<=\.)\s+/);
  const satz = teile.filter(x => !/^(Höchstwert|Die Temperatur|Bis Mitternacht kühlt|In der Nacht kühlt)/i.test(x)).join(" ");
  const satzS = w.addStack(); satzS.size = new Size(0, K ? 44 : 34); satzS.layoutVertically();      // feste Hoehe: zwei Zeilen sind immer sicher
  if (K) { satzS.backgroundColor = farbe("#c8242b"); satzS.cornerRadius = 4; satzS.borderColor = farbe("#5e1214"); satzS.borderWidth = 1.2; satzS.setPadding(4, 10, 4, 10); satzS.centerAlignContent(); }   // rote Funktafel wie in der App
  text(satzS, satz, SF.systemFont(13.5), K ? farbe("#f3e6c8") : SOFT, { zeilen: 2, skala: .8 });
  w.addSpacer(5);

  if (grafik(w)) w.addSpacer(5);

  // Heute, Morgen, Uebermorgen als eigene Kapseln, getoent wie die Tage in der App; der Name kommt aus dem Datum, falls die Daten von gestern sind
  const ds = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`, jt = new Date();
  const TAGNAME = { [ds(jt)]: "Heute", [ds(new Date(jt.getFullYear(), jt.getMonth(), jt.getDate() + 1))]: "Morgen" };
  const WTAG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
  d.woche.slice(0, K ? 2 : 3).forEach((t, i) => {
    if (i) w.addSpacer(4);
    const [ton, ta] = tagesTon(t), g = new LinearGradient();
    g.colors = K ? [farbe(ton, Math.min(.5, ta * .8)), farbe("#0a0e20", .55)] : B ? [farbe(mischHex("#f4eee0", ton, Math.min(.45, ta * .7))), farbe("#f4eee0")] : [farbe(ton, Math.min(.6, ta * .95)), farbe(ton, .06)]; g.locations = [0, 1]; g.startPoint = new Point(0, .5); g.endPoint = new Point(1, .5);
    const z = w.addStack(); z.layoutHorizontally(); z.centerAlignContent(); z.size = new Size(0, 47); z.cornerRadius = K ? 3 : B ? 0 : 14; z.backgroundGradient = g; if (K) { z.borderColor = farbe("#efe2c4", .5); z.borderWidth = 1.2; } z.setPadding(0, 10, 0, 8);
    const a = z.addStack(); a.layoutVertically(); a.size = new Size(78, 0);
    text(a, TAGNAME[t.datum] || WTAG[new Date(t.datum + "T12:00").getDay()], SF.boldRoundedSystemFont(18), WEISS, { zeilen: 1, skala: .7 });
    text(a, `${t.datum.slice(8, 10)}.${t.datum.slice(5, 7)}.`, SF.mediumSystemFont(13), SOFT);
    const b = z.addStack(); b.layoutVertically(); b.size = new Size(62, 0); b.centerAlignContent();
    const bs = b.addStack(); bs.addSpacer(); symbol(bs, t.symbol, false, 27); bs.addSpacer();
    if (t.regen >= .1 && t.regen_prozent != null) { const bp = b.addStack(); bp.size = new Size(62, 14); bp.centerAlignContent(); const rt = text(bp, risikoWort(t.regen_prozent), SF.semiboldSystemFont(10.5), BLAU, { zeilen: 1, skala: .6 }); if (rt) rt.centerAlignText(); }   // 11 pt: "sehr hoch" passt ganz, alle Tage gleich gross
    z.addSpacer(2);
    const c = z.addStack(); c.layoutVertically(); c.spacing = 2;
    tempBox(c, t.max); tempBox(c, t.min);
    z.addSpacer();
    const e = z.addStack(); e.layoutVertically(); e.spacing = 0;
    info(e, "wind", `Böen ${t.boe} km/h`, BOEFARBE(t.boe) ? farbe(BOEFARBE(t.boe)) : SOFT);
    info(e, "drop.fill", t.regen >= .1 ? `${de(t.regen)} mm` : "trocken", t.regen >= .1 ? BLAU : SOFT);
    info(e, "sun.max.fill", `${de(t.sonne_h)} h Sonne`, t.sonne_h >= 1 ? GELB : SOFT);
  });
}

function mittel() {
  const j = d.jetzt, h = d.heute;
  w.setPadding(10, 14, 8, 14);
  // eine Kopfzeile: Temperatur, Symbol, Ort und Wetterlage, rechts Hoechst- und Tiefstwert
  const kopf = w.addStack(); kopf.layoutHorizontally(); kopf.centerAlignContent();
  plakatTemp(text(kopf, grad(jetztTemp()), SF.lightRoundedSystemFont(34)));
  kopf.addSpacer(6); symbol(kopf, j.symbol, d.nacht, 22); kopf.addSpacer(8);
  const mitte = kopf.addStack(); mitte.layoutVertically(); mitte.size = new Size(masse().breit - 212, 0);   // feste Breite, damit rechts Platz bleibt
  ortZeile(mitte, 13);
  text(mitte, kurzText() || j.text, SF.mediumSystemFont(12), SOFT, { zeilen: 1, skala: .75 });
  kopf.addSpacer(6);
  const rechts = kopf.addStack(); rechts.layoutVertically(); rechts.size = new Size(78, 0);
  const ht = rechts.addStack(); ht.addSpacer(); text(ht, `H ${grad(h.max)}  T ${grad(h.min)}`, SF.semiboldRoundedSystemFont(13), WEISS, { zeilen: 1 });
  const zs = rechts.addStack(); zs.addSpacer();
  const alter = Math.round((Date.now() - new Date(d.stand).getTime()) / 60000);
  text(zs, d.ersatz ? "Ersatzdaten" : `Stand ${d.stand.slice(11, 16)}`, SF.mediumSystemFont(11.5), d.ersatz || veraltet || alter > 45 ? WARN : SOFT, { zeilen: 1 });
  w.addSpacer(5);
  grafik(w);
}

function klein() {
  const j = d.jetzt, h = d.heute;
  w.setPadding(12, 14, 12, 12);
  ortZeile(w, 13);
  w.addSpacer(2);
  const tz = w.addStack(); tz.layoutHorizontally(); tz.centerAlignContent();
  plakatTemp(text(tz, grad(jetztTemp()), SF.lightRoundedSystemFont(42))); tz.addSpacer(); symbol(tz, j.symbol, d.nacht, 26);
  text(w, j.text, SF.mediumSystemFont(13), SOFT, { zeilen: 1, skala: .7 });
  text(w, `H ${grad(h.max)}  T ${grad(h.min)}`, SF.semiboldRoundedSystemFont(13.5), WEISS, { zeilen: 1 });
  w.addSpacer();
  text(w, kurzText(), SF.mediumSystemFont(11.5), d.nowcast && d.nowcast.regnet ? BLAU : SOFT, { zeilen: 2, skala: .8 });
}

// Sperrbildschirm: iOS faerbt die Inhalte selbst ein
function sperrRund() {
  w.addAccessoryWidgetBackground = true;
  w.addSpacer();
  const s = w.addStack(); s.addSpacer(); const sf = SFSymbol.named((SYM[d.jetzt.symbol] || SYM.wolkig)[d.nacht && SYM[d.jetzt.symbol]?.[2] ? 2 : 0]) || SFSymbol.named("cloud.fill");
  sf.applyFont(Font.systemFont(15)); const im = s.addImage(sf.image); im.imageSize = new Size(17, 17); s.addSpacer();
  const t = w.addStack(); t.addSpacer(); text(t, grad(jetztTemp()), SF.semiboldRoundedSystemFont(18), WEISS); t.addSpacer();
  w.addSpacer();
}
function sperrRechteck() {
  const z = w.addStack(); z.layoutHorizontally(); z.centerAlignContent();
  const sf = SFSymbol.named((SYM[d.jetzt.symbol] || SYM.wolkig)[0]) || SFSymbol.named("cloud.fill");
  sf.applyFont(Font.systemFont(13)); const im = z.addImage(sf.image); im.imageSize = new Size(15, 15); z.addSpacer(4);
  text(z, grad(jetztTemp()), SF.semiboldRoundedSystemFont(15), WEISS); z.addSpacer(6);
  text(z, `H ${grad(d.heute.max)} T ${grad(d.heute.min)}`, SF.mediumSystemFont(12), WEISS, { zeilen: 1, skala: .8 });
  text(w, kurzText(), SF.mediumSystemFont(12.5), WEISS, { zeilen: 2, skala: .8 });
}
function sperrZeile() { text(w, `${grad(jetztTemp())} ${kurzText() || d.jetzt.text}`, SF.mediumSystemFont(12), WEISS, { zeilen: 1 }); }

if (!d) {
  if (SPERR) text(w, "GigioWetter: keine Daten", SF.mediumSystemFont(12), WEISS, { zeilen: 2 });
  else {
    w.backgroundColor = farbe(B ? "#ddd2b6" : "#16263a"); w.setPadding(14, 16, 14, 16);
    text(w, "GigioWetter", SF.boldRoundedSystemFont(18));
    w.addSpacer(6);
    text(w, "Keine Wetterdaten erreichbar. Das Widget versucht es in 15 Minuten wieder.", SF.systemFont(14), SOFT);
  }
} else if (FAMILIE === "accessoryCircular") sperrRund();
else if (FAMILIE === "accessoryRectangular") sperrRechteck();
else if (FAMILIE === "accessoryInline") sperrZeile();
else {
  await hintergrund(w);
  if (FAMILIE === "small") klein(); else if (FAMILIE === "medium") mittel(); else gross();
}

if (config.runsInWidget) Script.setWidget(w);
else {
  console.log(PROTOKOLL.join("\n") + `\nLauf ${((Date.now() - START) / 1000).toFixed(1)} s`);          // Diagnose steht im Scriptable-Protokoll
  await w.presentLarge();
}
Script.complete();
