// GIGIOWETTER Widget fuer Scriptable: gross, mittel, klein und fuer den Sperrbildschirm
// Wird vom kleinen Lader-Skript in Scriptable geholt. Die Wetterdaten kommen aus derselben daten.js wie die Web-App,
// dadurch zeigt das Widget immer dieselben Werte wie GigioWetter.
// Widget-Parameter (lange auf das Widget druecken, "Widget bearbeiten"): modern (Vorgabe), klassisch, dark oder kosmos.

const START = Date.now(), FRIST = START + 12000;   // Zeitbudget: iOS bricht zu lange Laeufe ab, dann bliebe das alte Bild stehen
const BASIS = "https://rmgsmart.github.io/wetter/";
const fm = FileManager.local(), dir = fm.documentsDirectory();
const datei = n => fm.joinPath(dir, "gigiowetter-" + n);
const FAMILIE = config.widgetFamily || "large";
const PARAM = String(args.widgetParameter || "").toLowerCase();
const LOOK = /klass/.test(PARAM) ? "klassisch" : /kosmos|sowjet|retro|space|sputnik/.test(PARAM) ? "kosmos" : /dark|dunkel|gigio|fell/.test(PARAM) ? "dark" : "modern";
const K = LOOK === "kosmos";   // frueher "gigio" (Fell) ist jetzt Dark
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
let d = null, veraltet = false, gespeichert = null;
try { if (fm.fileExists(LETZTE)) gespeichert = JSON.parse(fm.readString(LETZTE)); } catch (e) {}
if (gespeichert && gespeichert._geholt && Date.now() - gespeichert._geholt < 10 * 60000 && config.runsInWidget) d = gespeichert;
else {
  try {
    const code = await holeDaten();
    if (code) {
      const Wetter = new Function("fetch", "localStorage", "navigator", "window", "setTimeout", "clearTimeout", "AbortController", code + "\nreturn Wetter;")
        (fetch, localStorage, navigator, window, setTimeout, clearTimeout, AbortController);
      d = await Promise.race([Wetter.laden(null, { schnell: false, widget: true, frist: FRIST }), warteBis(FRIST + 3000)]);   // im Widget auf den echten Standort warten
      // Wien: genaue Vorhersage bis zur Frist abwarten, sonst bleibt die fuer 1010 Wien (oder die zuletzt geladene genaue)
      if (d && d.genau) { const g = await Promise.race([d.genau, warteBis(FRIST + 1000)]); if (g) d = g; else d.ersatz = d.ersatz || "wien"; }
      if (d && d.spaeter) await Promise.race([d.spaeter, warteBis(Math.min(FRIST + 2000, Date.now() + 2500))]);   // Messwerte, falls schnell genug
      if (d) { d._geholt = Date.now(); fm.writeString(LETZTE, JSON.stringify(d)); }
    }
  } catch (e) { console.log("Laden fehlgeschlagen: " + e); }
  if (!d && gespeichert) { d = gespeichert; veraltet = true; }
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
} : Font;

/* ---------- Farben und Symbole ---------- */
const farbe = (hex, a = 1) => new Color(hex, a);
const WEISS = farbe(K ? "#f3e6c8" : "#ffffff"), SOFT = farbe(K ? "#f3e6c8" : "#ffffff", K ? .8 : .72), LINIE = farbe("#ffffff", .18), BLAU = farbe("#8fd6ff");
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
  img.tintColor = farbe(n ? s[3] : s[1]);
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
// Dark: fast schwarz, unten ein Hauch Wetterfarbe
const DARK = { sonnig: "#16140f", heiter: "#16140f", hitze: "#19100d", regen: "#0d1319", "nacht-regen": "#0d1319", gewitter: "#120f18", sturm: "#0d1414",
  schnee: "#10141a", "nacht-schnee": "#10141a", frost: "#10141a", "nacht-klar": "#0c0d16" };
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
  const alter = Math.round((Date.now() - new Date(d.stand).getTime()) / 60000);
  const stand = d.ersatz ? (d.ersatz === "alt" ? `GEOSPHERE ${d.geoStand.slice(11, 16)}` : d.ersatz === "wien" ? "DATEN 1010 WIEN" : "OPEN-METEO") : alter < 1 ? "GERADE AKTUALISIERT" : alter < 60 ? `VOR ${alter} MIN` : `STAND ${d.stand.slice(11, 16)}`;
  const ortT = String(d.ort || "").toUpperCase(), gr0 = 9.5, ab0 = .9;
  let bo = russoBreite(ortT, gr0, ab0) + 12 + russoBreite(stand, gr0, ab0), gr = gr0;
  if (bo > bw * .62) { gr = gr0 * bw * .62 / bo; bo = bw * .62; }
  const pw = bo + 30, py = 11, ph = 20;
  const pl = new Path(); pl.addRoundedRect(new Rect(x0, py + 1.5, pw, ph), 3, 3); dc.addPath(pl); dc.setFillColor(farbe("#6f5320")); dc.fillPath();
  for (let i = 0; i < 10; i++) { const r = new Path(); r.addRoundedRect(new Rect(x0, py + ph * i / 10, pw, ph / 10 + .6), i === 0 || i === 9 ? 3 : 0, i === 0 || i === 9 ? 3 : 0); dc.addPath(r); dc.setFillColor(farbe(mischHex("#f0c766", "#c9932e", i / 9))); dc.fillPath(); }
  kreis(dc, x0 + 7, py + ph / 2, 1.8, farbe("#6f5320")); kreis(dc, x0 + pw - 7, py + ph / 2, 1.8, farbe("#6f5320"));
  const bl = py + ph / 2 + RUSSO.cap * gr / RUSSO.upm / 2;
  const wo = russo(dc, ortT, x0 + 15, bl, gr, SCHW, ab0);
  russo(dc, "·", x0 + 15 + wo + 3, bl, gr, farbe("#1a1d2e", .6), ab0);
  russo(dc, stand, x0 + 15 + wo + 12, bl, gr, farbe("#1a1d2e", .72), ab0);
  // Temperatur
  const tg = 80, tb = 40 + RUSSO.cap * tg / RUSSO.upm, tt = grad(jetztTemp());
  russo(dc, tt, x0 + 4, tb + 4, tg, hell ? SCHW : farbe("#c8242b"), -1.5);
  russo(dc, tt, x0, tb, tg, CREME, -1.5);
  // schraeges rotes Band mit der Wetterlage
  const lage = String(d.jetzt.text || "").toUpperCase(), bg = 12.5, bab = 1;
  let lb = russoBreite(lage, bg, bab), bgr = bg; if (lb > bw * .58) { bgr = bg * bw * .58 / lb; lb = bw * .58; }
  const by = tb + 8, bhh = 23, bwid = lb + 28, sk = bhh * .21;
  const band = (dx, dy, f) => { const q = new Path(); q.move(new Point(x0 + sk + dx, by + dy)); q.addLine(new Point(x0 + bwid + sk + dx, by + dy)); q.addLine(new Point(x0 + bwid + dx, by + bhh + dy)); q.addLine(new Point(x0 + dx, by + bhh + dy)); q.closeSubpath(); dc.addPath(q); dc.setFillColor(f); dc.fillPath(); };
  band(3, 3, SCHW); band(0, 0, farbe("#c8242b"));
  russo(dc, lage, x0 + 14 + sk * .3, by + bhh / 2 + RUSSO.cap * bgr / RUSSO.upm / 2, bgr, CREME, bab, .21);
  // dunkle Plakette: Hoechst- und Tiefstwert, Sonnenzeiten
  const h = d.heute, wert = `H: ${grad(h.max)}  T: ${grad(h.min)}`, sonne = `  ·  SONNE ${h.sonnenaufgang} BIS ${h.sonnenuntergang}`, pg = 9.5, pab = .7;
  const pwid = russoBreite(wert + sonne, pg, pab) + 20, pyy = by + bhh + 7, phh = 19;
  const r2 = new Path(); r2.addRect(new Rect(x0, pyy, pwid, phh)); dc.addPath(r2); dc.setFillColor(farbe("#0a0e20", .55)); dc.fillPath();
  const pbl = pyy + phh / 2 + RUSSO.cap * pg / RUSSO.upm / 2;
  const wv = russo(dc, wert, x0 + 10, pbl, pg, CREME, pab);
  russo(dc, sonne, x0 + 10 + wv + pab, pbl, pg, farbe("#efe2c4", .75), pab);
  return pyy + phh;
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
  // Umlaufbahn (gestrichelt, schraeg) und Sputnik
  const bahn = t => { const a = -16 * Math.PI / 180, ex = Math.cos(t) * r * 1.5, ey = Math.sin(t) * r * .5; return [cx + ex * Math.cos(a) - ey * Math.sin(a), cy + ex * Math.sin(a) + ey * Math.cos(a)]; };
  for (let t = 0; t < Math.PI * 2; t += .12) { const [x1, y1] = bahn(t), [x2, y2] = bahn(t + .05); linie(dc, x1, y1, x2, y2, new Color("#efe2c4", .6), 1); }
  // Planet mit Gradnetz
  kreis(dc, cx, cy, r, farbe(pl, pa));
  dc.setStrokeColor(new Color(netz, .55 * pa)); dc.setLineWidth(1.6);
  [.33, .68].forEach(k => { const p = new Path(); p.addEllipse(new Rect(cx - r * k, cy - r, 2 * r * k, 2 * r)); dc.addPath(p); dc.strokePath(); });
  linie(dc, cx, cy - r, cx, cy + r, new Color(netz, .55), 1.6);
  [-.48, 0, .48].forEach(k => { const y = cy + k * r, hb = Math.sqrt(r * r - (k * r) ** 2); linie(dc, cx - hb, y, cx + hb, y, new Color(netz, .55), 1.6); });
  // vordere Haelfte der Bahn ueber dem Planeten, Sputnik vorne links
  for (let t = 0; t < Math.PI; t += .12) { const [x1, y1] = bahn(t), [x2, y2] = bahn(t + .05); linie(dc, x1, y1, x2, y2, new Color("#efe2c4", .75), 1); }
  const [sx, sy] = bahn(FAMILIE === "large" ? 3.65 : .55);
  [[-15, -5], [-16, -1], [-15, 3], [-13, 7]].forEach(([dx, dy]) => linie(dc, sx, sy, sx + dx, sy + dy, farbe("#efe2c4"), 1));
  kreis(dc, sx, sy, 4, farbe("#d8d6cf"));
  // roter Stern mit Goldrand oben links am Planeten
  const sr = r * .2, sxs = cx - r * .82, sys = cy - r * .62, sp = new Path();
  for (let i = 0; i < 10; i++) { const w = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? sr * .45 : sr; const pt = new Point(sxs + Math.cos(w) * rr, sys + Math.sin(w) * rr); i ? sp.addLine(pt) : sp.move(pt); }
  sp.closeSubpath(); dc.addPath(sp); dc.setFillColor(farbe("#c8242b")); dc.fillPath(); dc.addPath(sp); dc.setStrokeColor(farbe("#e3a83b")); dc.setLineWidth(1.5); dc.strokePath();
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
  const [a, b] = LOOK === "dark" ? ["#0a0b0d", DARK[sky] || "#111316"] : KLASSISCH[sky] || KLASSISCH.bewoelkt;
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
  const b = stack.addStack(); b.size = new Size(52, 22); b.cornerRadius = K ? 2 : 7; b.backgroundColor = tempFarbe(t); b.centerAlignContent();
  b.addSpacer(); const tt = text(b, grad(t), K ? kf("Futura-CondensedExtraBold", 17, Font.boldSystemFont(16)) : SF.semiboldRoundedSystemFont(17), farbe("#10202a")); if (K) tt.shadowColor = new Color("#000000", 0); b.addSpacer();
}


/* ---------- 24-Stunden-Grafik wie in der App ---------- */
// Breite des grossen Widgets je nach iPhone (Punkte), davon geht der Rand ab
function inhaltBreite() {
  let b = 393; try { b = Device.screenSize().width; } catch (e) {}
  const widget = b >= 440 ? 372 : b >= 428 ? 364 : b >= 414 ? 360 : b >= 402 ? 344 : b >= 390 ? 338 : 329;
  return widget - 32;
}
const BOEFARBE = b => b >= 80 ? "#ff5e57" : b >= 60 ? "#ff9f43" : b >= 40 ? "#ffd24d" : null;
function kreis(dc, x, y, r, c) { const p = new Path(); p.addEllipse(new Rect(x - r, y - r, 2 * r, 2 * r)); dc.addPath(p); dc.setFillColor(c); dc.fillPath(); }
function linie(dc, x1, y1, x2, y2, c, bw) { const p = new Path(); p.move(new Point(x1, y1)); p.addLine(new Point(x2, y2)); dc.addPath(p); dc.setStrokeColor(c); dc.setLineWidth(bw); dc.strokePath(); }
function wolke(dc, x, y, s, c) {      // Wolke mit Mittelpunkt x, y und Breite etwa 2 s
  kreis(dc, x - .48 * s, y + .12 * s, .42 * s, c); kreis(dc, x + .05 * s, y - .18 * s, .55 * s, c); kreis(dc, x + .55 * s, y + .14 * s, .38 * s, c);
  const p = new Path(); p.addRoundedRect(new Rect(x - .9 * s, y + .05 * s, 1.83 * s, .48 * s), .24 * s, .24 * s); dc.addPath(p); dc.setFillColor(c); dc.fillPath();
}
function sonne(dc, x, y, r) {
  const c = farbe("#ffc933");
  for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; linie(dc, x + Math.cos(a) * (r + 2), y + Math.sin(a) * (r + 2), x + Math.cos(a) * (r + 4.2), y + Math.sin(a) * (r + 4.2), c, 1.5); }
  kreis(dc, x, y, r, c);
}
function mond(dc, x, y, r) {
  const p = new Path(); p.move(new Point(x + .2 * r, y - r));
  p.addCurve(new Point(x + .2 * r, y + r), new Point(x - 1.25 * r, y - r), new Point(x - 1.25 * r, y + r));
  p.addCurve(new Point(x + .2 * r, y - r), new Point(x - .45 * r, y + .7 * r), new Point(x - .45 * r, y - .7 * r));
  dc.addPath(p); dc.setFillColor(farbe("#ffe38a")); dc.fillPath();
}
function flocke(dc, x, y, r) {                // Schneeflocke mit sechs Armen
  [90, 30, 150].forEach(g => { const a = g * Math.PI / 180, dx = Math.cos(a) * r, dy = Math.sin(a) * r; linie(dc, x - dx, y - dy, x + dx, y + dy, WEISS, 1.3); });
}
// Symbol einmal in eigenes Bild zeichnen, dann beliebig gross einsetzen
const SYMBILD = {};
function symbolBild(sym, nacht) {
  const key = sym + (nacht ? "n" : "t");
  if (!SYMBILD[key]) { const d2 = new DrawContext(); d2.size = new Size(32, 32); d2.opaque = false; d2.respectScreenScale = true; zeichneSymbol(d2, sym, nacht, 16, 16); SYMBILD[key] = d2.getImage(); }
  return SYMBILD[key];
}
function zeichneSymbol(dc, sym, nacht, x, y) {      // Symbol etwa 26 Punkte breit, Mitte x, y
  const W1 = farbe("#f3f6fb"), W2 = farbe("#c6d0dc");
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
    xs.forEach(o => linie(dc, x + o + 1, y + 6.5, x + o - .5, y + 10.5, farbe("#49b6ff"), 1.8));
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
  dc.setFillColor(K ? farbe("#0a0e20", .5) : farbe("#ffffff", .08)); dc.fillRect(new Rect(0, 0, W, H));
  const rand = new Path(); rand.addRoundedRect(new Rect(.5, .5, W - 1, H - 1), K ? 4 : 14, K ? 4 : 14); dc.addPath(rand); dc.setStrokeColor(K ? farbe("#efe2c4", .55) : farbe("#ffffff", .16)); dc.setLineWidth(K ? 1.4 : 1); dc.strokePath();
  if (K) [[6, 6], [W - 6, 6], [6, H - 6], [W - 6, H - 6]].forEach(([nx, ny]) => kreis(dc, nx, ny, 1.8, farbe("#efe2c4", .7)));   // Nieten
  // Beschriftete Spalten: jetzt und dann alle 3 Stunden
  const zeig = []; for (let k = 0; k < n; k++) zeig.push(k * SP);
  st = st.slice(0, (n - 1) * SP + 1);
  // Regen ganz dezent unter der Kurve
  st.forEach((s, i) => { if (s.regen < .05) return; const h = Math.max(1.5, Math.min(1, s.regen / 3) * 9); dc.setFillColor(farbe("#6cc4ff", .5)); dc.fillRect(new Rect(x(i) - schritt * .35, yT1 + 4 - h, schritt * .7, h)); });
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
    const bf = BOEFARBE(s.boe), c = bf ? farbe(bf) : farbe("#ffffff", .62);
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
  if (d.ersatz) info(stack, "exclamationmark.triangle.fill", d.ersatz === "alt" ? `GeoSphere ${d.geoStand.slice(11, 16)}` : d.ersatz === "wien" ? "1010 Wien" : "Open-Meteo", farbe("#ffb340"));
  else info(stack, "clock", alter < 1 ? "gerade" : alter < 60 ? `vor ${alter} min` : `Stand ${d.stand.slice(11, 16)}`, veraltet || alter > 45 ? farbe("#ffb340") : WEISS);
}
const jetztTemp = () => { const m = d.messung && Date.now() - new Date(d.messung.zeit).getTime() < 60 * 60000 ? d.messung : null; return m ? m.temp : d.jetzt.temp; };
function grafik(stack) {
  const ab = Date.now() - 30 * 60000, st = (d.stunden || []).filter(x => new Date(x.zeit).getTime() >= ab).slice(0, 25);
  if (st.length <= 3) return false;
  const gh = 92;
  const gs = stack.addStack(); gs.size = new Size(0, gh); gs.cornerRadius = K ? 4 : 14;    // volle Breite, das Bild fuellt den Rahmen
  gs.backgroundImage = verlauf(st, inhaltBreite() + 8, gh); gs.addSpacer();
  return true;
}

function gross() {
  const j = d.jetzt, h = d.heute;
  w.setPadding(12, 16, 8, 16);
  if (K) { w.addSpacer(Math.max(0, KOPF_ENDE - 12 + 7)); }                 // Kosmos: der Kopf ist ins Hintergrundbild gezeichnet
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
  info(rechts, "sunrise.fill", h.sonnenaufgang, farbe("#ffd866"));
  info(rechts, "sunset.fill", h.sonnenuntergang, farbe("#ffb070"));
  standZeile(rechts);
  w.addSpacer(3);
  }
  // Zusammenfassung wie in der App (der Nowcast steckt schon drin), ohne den Satz zur Temperatur (steht in den Kaestchen)
  const teile = (h.satz || "").split(/(?<=\.)\s+/);
  const satz = teile.filter(x => !/^(Höchstwert|Die Temperatur|Bis Mitternacht kühlt|In der Nacht kühlt)/i.test(x)).join(" ");
  const satzS = w.addStack(); satzS.size = new Size(0, K ? 37 : 34); satzS.layoutVertically();      // feste Hoehe: zwei Zeilen sind immer sicher
  text(satzS, satz, SF.systemFont(13.5), SOFT, { zeilen: 2, skala: .8 });
  w.addSpacer(5);

  if (grafik(w)) w.addSpacer(5);

  // Heute, Morgen, Uebermorgen als eigene Kapseln, getoent wie die Tage in der App; der Name kommt aus dem Datum, falls die Daten von gestern sind
  const ds = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`, jt = new Date();
  const TAGNAME = { [ds(jt)]: "Heute", [ds(new Date(jt.getFullYear(), jt.getMonth(), jt.getDate() + 1))]: "Morgen" };
  const WTAG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
  d.woche.slice(0, K ? 2 : 3).forEach((t, i) => {
    if (i) w.addSpacer(4);
    const [ton, ta] = tagesTon(t), g = new LinearGradient();
    g.colors = K ? [farbe(ton, Math.min(.5, ta * .8)), farbe("#0a0e20", .55)] : [farbe(ton, Math.min(.6, ta * .95)), farbe(ton, .06)]; g.locations = [0, 1]; g.startPoint = new Point(0, .5); g.endPoint = new Point(1, .5);
    const z = w.addStack(); z.layoutHorizontally(); z.centerAlignContent(); z.size = new Size(0, 47); z.cornerRadius = K ? 3 : 14; z.backgroundGradient = g; if (K) { z.borderColor = farbe("#efe2c4", .5); z.borderWidth = 1.2; } z.setPadding(0, 10, 0, 8);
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
    info(e, "wind", `Böen ${t.boe} km/h`, t.boe >= 60 ? farbe("#ff9f43") : t.boe >= 40 ? farbe("#ffd24d") : SOFT);
    info(e, "drop.fill", t.regen >= .1 ? `${de(t.regen)} mm` : "trocken", t.regen >= .1 ? BLAU : SOFT);
    info(e, "sun.max.fill", `${de(t.sonne_h)} h Sonne`, t.sonne_h >= 1 ? farbe("#ffd866") : SOFT);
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
  text(zs, d.ersatz ? "Ersatzdaten" : alter < 1 ? "gerade" : alter < 60 ? `vor ${alter} min` : `Stand ${d.stand.slice(11, 16)}`, SF.mediumSystemFont(11.5), d.ersatz || veraltet || alter > 45 ? farbe("#ffb340") : SOFT, { zeilen: 1 });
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
    w.backgroundColor = farbe("#16263a"); w.setPadding(14, 16, 14, 16);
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
