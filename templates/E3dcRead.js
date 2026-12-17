// @templateName E3/DC Hauskraftwerk lesen
// @templateName.en E3/DC home power station read
// @category Energie
// @category.en Energy
// @version 1.0
//
// Liest ein E3/DC Hauskraftwerk über Modbus TCP im E3/DC Simple-Mode nach der Anleitung "Modbus/TCP-Schnittstelle"
// V2.90: Leistungen, Batterie, Notstrom, EMS-Status, PV-Strings, Wallboxen, Leistungsmesser und Wechselrichter, dazu
// einen JSON-Text für die Multi-Statusanzeige (Ausgang status).
// Liest beim Start der Logik, dann im Abstand von interval und bei einem true an read. Ausgänge erhalten nur
// geänderte Werte. Leistungen in W, Energien in kWh. Vorzeichen: gridPower > 0 Netzbezug, < 0 Einspeisung;
// batteryPower > 0 Laden, < 0 Entladen. Der Ausgang registers enthält alle gelesenen Werte als JSON, auch die Phasen
// der Leistungsmesser, alle Bits der Wallboxen und die Zusatzsolarwechselrichter.
// Register, die das Gerät nicht kennt (ältere Firmware), bleiben ohne Wert; nach einem Update die Logik neu starten.
// errorCode: 0 = ok, 20 = kein E3/DC Simple-Mode (Magicbyte fehlt), sonst die Fehler-Codes des Modbus-Bausteins
// (siehe Funktion request); die übrigen Ausgänge behalten dann ihren Wert.
// Am Gerät: Hauptmenü > Smart-Funktionen > Smart Home > Modbus einschalten, Protokoll E3DC, Gerät 1, Port 502.
// lowWordFirst: Reihenfolge der zwei Register eines 32-Bit-Werts. Nur ändern, wenn die Leistungen unsinnig groß sind.
//
// @inputs 1
// @params 5
// @outputs 60
// @input1 read: bool = false
// @param1 host: string = "192.168.1.40"
// @param2 port: integer = 502 [1..65535]
// @param3 unitId: integer = 1 [0..255]
// @param4 interval: timespan = 30s
// @param5 lowWordFirst: bool = true
// @output1 status: string
// @output2 errorCode: integer
// @output3 pvPower: integer
// @output4 batteryPower: integer
// @output5 loadPower: integer
// @output6 gridPower: integer
// @output7 externalPower: integer
// @output8 wallboxPower: integer
// @output9 wallboxSolarPower: integer
// @output10 autarky: integer
// @output11 selfConsumption: integer
// @output12 batterySoc: integer
// @output13 storedEnergy: number
// @output14 maxEnergy: number
// @output15 maxChargePower: integer
// @output16 maxDischargePower: integer
// @output17 emergencyPower: integer
// @output18 emergencyPowerText: string
// @output19 emsStatus: integer
// @output20 chargeLocked: bool
// @output21 dischargeLocked: bool
// @output22 emergencyPossible: bool
// @output23 weatherCharging: bool
// @output24 curtailed: bool
// @output25 chargeLockTime: bool
// @output26 dischargeLockTime: bool
// @output27 sgReady: integer
// @output28 powerAvailable: bool
// @output29 string1Voltage: integer
// @output30 string2Voltage: integer
// @output31 string1Current: number
// @output32 string2Current: number
// @output33 string1Power: integer
// @output34 string2Power: integer
// @output35 wallbox0Ctrl: integer
// @output36 wallbox1Ctrl: integer
// @output37 wallbox2Ctrl: integer
// @output38 wallbox3Ctrl: integer
// @output39 wallbox4Ctrl: integer
// @output40 wallbox5Ctrl: integer
// @output41 wallbox6Ctrl: integer
// @output42 wallbox7Ctrl: integer
// @output43 meter0Power: integer
// @output44 meter1Power: integer
// @output45 meter2Power: integer
// @output46 meter3Power: integer
// @output47 meter4Power: integer
// @output48 meter5Power: integer
// @output49 meter6Power: integer
// @output50 meter7Power: integer
// @output51 inverterCount: integer
// @output52 inverterMode: integer
// @output53 inverterActivePower: integer
// @output54 inverterReactivePower: integer
// @output55 inverterApparentPower: integer
// @output56 gridFrequency: number
// @output57 model: string
// @output58 serialNumber: string
// @output59 firmware: string
// @output60 registers: string

// Icon-Nummern der Multi-Statusanzeige (IconId aus dem GPA-Icon-Katalog).
const ICON = {
  commError: 270, // Technikfehler
  ok: 320, // Grüner Haken
  warning: 113, // Achtung
  info: 108, // Info
  firmware: 402, // Software-Update
  emergency: 164, // Stromversorgung
  inverter: 873, // Wechselrichter
  pv: 536, // Photovoltaik
  load: 63, // Haus
  grid: 971, // Stromnetz
  external: 62, // Sonnenkollektor
  autarky: 537, // Sonniges Haus
  selfConsumption: 879, // Energiefluss
  battery: 883, // Batteriespeicher
  soc: 419, // Batterie
  socLow: 420, // Batteriestatus kritisch
  storedEnergy: 767, // Energie
  charge: 768, // Energiezufuhr
  discharge: 769, // Energieausgang
  locked: 9, // Schloss zu
  unlocked: 8, // Schloss offen
  lockTime: 94, // Zeitschaltuhr
  forecast: 877, // Solarleistungsprognose – Modell 1
  heatPump: 876, // Wärmepumpe
  wallbox: 874, // Wallbox — Variante 1
  car: 880, // Elektroauto
  socket: 15, // Steckdose
  start: 474, // Abspielen
  stop: 668, // Stop
  mixed: 814, // Sonnig und bewölkt
  sun: 2, // Sonne
  power: 900, // Leistungsmesser
  current: 901, // "Aktuell", englisch "Current": elektrischer Strom
  voltage: 902, // Spannung
  meter: 773, // Zähler
};

const EMERGENCY = ['nicht unterstützt', 'aktiv (Netzausfall)', 'nicht aktiv', 'nicht verfügbar', 'Motorschalter aus'];

// Typen von Leistungsmessern (Kapitel 3.1.7); andere werden nicht angezeigt.
const METER_TYPES = {
  1: 'Netzanschluss', 2: 'Externe Produktion', 3: 'Zweirichtungszähler', 4: 'Externer Verbrauch', 5: 'Farm', 7: 'Wallbox',
  8: 'Externer Leistungsmesser Farm', 9: 'Datenanzeige', 10: 'Regelungsbypass',
};

// ---------------------------------------------------------------------------------------------------------------------
// Lesen

// Liest alle Register über eine Verbindung in möglichst wenigen Abfragen (das Gerät verträgt höchstens 10 je Sekunde).
async function poll() {
  const conn = await connect();
  try {
    await findOffset(conn);

    // Der Identifikationsblock ändert sich nicht: nur einmal lesen.
    if (!node.state.device) {
      const r = await readRegisters(conn, 40001, 67);
      node.state.device = {
        modbusVersion: `${r.u16(40002) >> 8}.${r.u16(40002) & 0xff}`,
        registerCount: r.u16(40003),
        manufacturer: text(r, 40004, 16),
        model: text(r, 40020, 16),
        serialNumber: text(r, 40036, 16),
        firmware: text(r, 40052, 16),
      };
    }

    // Leistungsdaten bis 40185; ältere Firmware endet bei 40137.
    const extended = await readOptional(conn, 40068, 118);
    const a = extended ?? (await readRegisters(conn, 40068, 70));
    const ready = await readOptional(conn, 40188, 1);
    const mode = await readOptional(conn, 40201, 1);
    const limits = await readOptional(conn, 40202, 8);
    const count = await readOptional(conn, 40212, 1);
    const ems = a.u16(40085);
    const bit = (number) => ((ems >> number) & 1) === 1;

    return {
      ...node.state.device,
      pvPower: a.s32(40068),
      batteryPower: a.s32(40070),
      loadPower: a.s32(40072),
      gridPower: a.s32(40074),
      externalPower: a.s32(40076),
      wallboxPower: a.s32(40078),
      wallboxSolarPower: a.s32(40080),
      autarky: a.u16(40082) >> 8,
      selfConsumption: a.u16(40082) & 0xff,
      batterySoc: a.u16(40083),
      emergencyPower: a.u16(40084),
      emsStatus: ems,
      chargeLocked: bit(0),
      dischargeLocked: bit(1),
      emergencyPossible: bit(2),
      weatherCharging: bit(3),
      curtailed: bit(4),
      chargeLockTime: bit(5),
      dischargeLockTime: bit(6),
      wallboxes: range(8).map((i) => wallbox(i, a.u16(40088 + i))),
      strings: range(3).map((i) => ({ voltage: a.u16(40096 + i), current: a.u16(40099 + i) / 100, power: a.u16(40102 + i) })),
      // Die Phasenleistungen gibt es ab 40138 noch einmal mit 32 Bit; diese laufen bei großen Anlagen nicht über.
      meters: range(8).map((i) => ({
        index: i,
        type: a.u16(40105 + 4 * i),
        phases: range(3).map((p) => (extended ? a.s32(40138 + 6 * i + 2 * p) : a.s16(40106 + 4 * i + p))),
      })),
      sgReady: a.u16(40137),
      powerAvailable: ready ? ready.u16(40188) === 1 : undefined,
      inverterMode: mode?.s16(40201),
      maxChargePower: limits?.s32(40202),
      maxDischargePower: limits?.s32(40204),
      storedEnergy: limits ? limits.s32(40206) / 1000 : undefined,
      maxEnergy: limits ? limits.s32(40208) / 1000 : undefined,
      inverterCount: count?.s16(40212),
      inverters: await readInverters(conn, count?.s16(40212)),
    };
  } finally {
    conn.close();
  }
}

// Wechselrichter 0 und Zusatzsolarwechselrichter 1 bis 7: je 34 Register ab 41000, bis zu 3 in einer Abfrage.
// Ohne Anzahl (ältere Firmware) einzeln, bis ein Wechselrichter fehlt.
async function readInverters(conn, count) {
  const result = [];
  const known = count >= 1;
  const total = known ? Math.min(count, 8) : 8;
  const step = known ? 3 : 1;
  for (let first = 0; first < total; first += step) {
    const size = Math.min(step, total - first);
    const r = await readOptional(conn, 41000 + 34 * first, 34 * size);
    if (!r) break;
    for (let i = first; i < first + size; i++) {
      const base = 41000 + 34 * i;
      const phases = (get, offset, width, factor = 1) => range(3).map((p) => get(base + offset + width * p) / factor);
      const inverter = {
        index: i,
        apparentPower: phases(r.s32, 0, 2),
        activePower: phases(r.s32, 6, 2),
        reactivePower: phases(r.s32, 12, 2),
        acVoltage: phases(r.s16, 18, 1, 10),
        acCurrent: phases(r.s16, 21, 1, 100),
        frequency: r.s16(base + 24) / 100,
        dcPower: phases(r.s16, 25, 1),
        dcVoltage: phases(r.s16, 28, 1, 10),
        dcCurrent: phases(r.s16, 31, 1, 100),
      };
      if (!known && i > 0 && sum(inverter.acVoltage) === 0 && sum(inverter.dcVoltage) === 0) return result;
      result.push(inverter);
    }
  }
  return result;
}

// WallBox_X_CTRL (Kapitel 3.1.8). Welche Bits belegt sind, hängt vom Typ der Wallbox ab.
function wallbox(index, ctrl) {
  const bit = (number) => ((ctrl >> number) & 1) === 1;
  return {
    index, ctrl, available: bit(0), solarMode: bit(1), stopped: bit(2), charging: bit(3), type2Locked: bit(4),
    type2Plugged: bit(5), schukoOn: bit(6), schukoPlugged: bit(7), schukoLocked: bit(8), relay16A1: bit(9),
    relay16A3: bit(10), relay32A3: bit(11), onePhase: bit(12),
  };
}

// Text aus count Registern bis zur ersten Null
function text(r, start, count) {
  let result = '';
  for (let i = 0; i < count; i++) {
    const word = r.u16(start + i);
    for (const code of [word >> 8, word & 0xff]) {
      if (code === 0) return result.trim();
      result += String.fromCharCode(code);
    }
  }
  return result.trim();
}

function range(count) {
  return Array.from({ length: count }, (_, i) => i);
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

// ---------------------------------------------------------------------------------------------------------------------
// Ausgänge

function outputs(d) {
  if (!d) return {};
  // Gleichnamige Werte gehen direkt an ihren Ausgang; Listen stehen vollständig nur im Ausgang registers.
  const result = {};
  for (const [name, value] of Object.entries(d)) if (node.outputs.includes(name)) result[name] = value;
  for (const w of d.wallboxes) result[`wallbox${w.index}Ctrl`] = w.ctrl;
  for (const m of d.meters) result[`meter${m.index}Power`] = sum(m.phases);
  for (const i of [0, 1]) {
    result[`string${i + 1}Voltage`] = d.strings[i].voltage;
    result[`string${i + 1}Current`] = d.strings[i].current;
    result[`string${i + 1}Power`] = d.strings[i].power;
  }
  const inverter = d.inverters[0];
  if (inverter) {
    result.inverterActivePower = sum(inverter.activePower);
    result.inverterReactivePower = sum(inverter.reactivePower);
    result.inverterApparentPower = sum(inverter.apparentPower);
    result.gridFrequency = inverter.frequency;
  }
  result.emergencyPowerText = emergencyText(d.emergencyPower);
  result.registers = JSON.stringify(d);
  return result;
}

// Nur die Werte, die sich seit dem letzten Lauf geändert haben (weniger Telegramme).
function changedOnly(values) {
  const last = (node.state.last ??= {});
  const result = {};
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined || last[name] === value) continue;
    last[name] = value;
    result[name] = value;
  }
  return result;
}

function emergencyText(value) {
  return EMERGENCY[value] ?? `unbekannt (${value})`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Multi-Statusanzeige: eine Kategorie je Bereich, IDs aus node.id

function statusJson(d, errorCode) {
  const id = `e3dc-${node.id}`;
  // Zeilen: [ID-Teil, Beschriftung, Text, Icon, Farbe]; leere Zeilen (false) entfallen.
  const group = (key, name, rows) => ({
    id: `${id}-${key}`,
    name,
    values: rows.filter(Boolean).map(([suffix, label, value, icon, color]) => ({ id: `${id}-${key}-${suffix}`, name: label, value, icon, color, hide: false })),
  });
  const category = (key, name, rows) => ({ id: `${id}-${key}`, name, group: group(`${key}-group`, name, rows), update: true });
  // Kategorie mit mehreren Gruppen: [[Schlüssel, Name, Zeilen], …]
  const categoryOfGroups = (key, name, groups) => ({
    id: `${id}-${key}`,
    name,
    groups: groups.map(([suffix, title, rows]) => ({ group: group(`${key}-${suffix}`, title, rows), update: true })),
    update: true,
  });

  const connection = ['comm', 'Verbindung', errorText(errorCode), errorCode ? ICON.commError : ICON.ok, errorCode ? 'red' : 'green'];
  if (!d) return JSON.stringify({ id, categories: [category('system', 'System', [connection])], update: true });

  const categories = [];
  const soc = ['soc', 'Ladezustand', `${d.batterySoc} %`, d.batterySoc < 10 ? ICON.socLow : ICON.soc, d.batterySoc < 10 ? 'red' : undefined];
  const battery = ['battery', d.batteryPower > 0 ? 'Batterie lädt' : d.batteryPower < 0 ? 'Batterie entlädt' : 'Batterie', power(Math.abs(d.batteryPower)), ICON.battery, d.batteryPower > 0 ? 'green' : d.batteryPower < 0 ? 'blue' : undefined];
  const wallboxes = d.wallboxes.filter((w) => w.available);

  categories.push(category('power', 'Leistung', [
    ['pv', 'Photovoltaik', power(d.pvPower), ICON.pv, d.pvPower > 0 ? 'green' : undefined],
    ['load', 'Hausverbrauch', power(d.loadPower), ICON.load],
    ['grid', d.gridPower > 0 ? 'Netzbezug' : d.gridPower < 0 ? 'Einspeisung' : 'Netz', power(Math.abs(d.gridPower)), ICON.grid, d.gridPower > 0 ? 'red' : d.gridPower < 0 ? 'green' : undefined],
    battery,
    soc,
    d.externalPower !== 0 && ['external', 'Zusätzliche Einspeiser', power(d.externalPower), ICON.external],
    wallboxes.length > 0 && ['wallbox', 'Wallbox', power(d.wallboxPower), ICON.wallbox, d.wallboxPower > 0 ? 'blue' : undefined],
    wallboxes.length > 0 && ['wallboxSolar', 'Wallbox aus Solar', power(d.wallboxSolarPower), ICON.sun, d.wallboxSolarPower > 0 ? 'green' : undefined],
    ['autarky', 'Autarkie', `${d.autarky} %`, ICON.autarky],
    ['self', 'Eigenverbrauch', `${d.selfConsumption} %`, ICON.selfConsumption],
  ]));

  categories.push(category('battery', 'Batterie', [
    soc,
    battery,
    d.storedEnergy !== undefined && ['stored', 'Gespeicherte Energie', `${number(d.storedEnergy, 1)} kWh`, ICON.storedEnergy],
    d.maxEnergy !== undefined && ['capacity', 'Speicherbare Energie', `${number(d.maxEnergy, 1)} kWh`, ICON.storedEnergy],
    d.maxChargePower !== undefined && ['maxCharge', 'Max. Ladeleistung', power(d.maxChargePower), ICON.charge],
    d.maxDischargePower !== undefined && ['maxDischarge', 'Max. Entladeleistung', power(Math.abs(d.maxDischargePower)), ICON.discharge],
    ['chargeLocked', 'Laden', d.chargeLocked ? 'gesperrt' : 'freigegeben', d.chargeLocked ? ICON.locked : ICON.unlocked, d.chargeLocked ? 'red' : 'green'],
    ['dischargeLocked', 'Entladen', d.dischargeLocked ? 'gesperrt' : 'freigegeben', d.dischargeLocked ? ICON.locked : ICON.unlocked, d.dischargeLocked ? 'red' : 'green'],
    ['chargeLockTime', 'Ladesperrzeit', d.chargeLockTime ? 'aktiv' : 'nicht aktiv', ICON.lockTime, d.chargeLockTime ? 'blue' : undefined],
    ['dischargeLockTime', 'Entladesperrzeit', d.dischargeLockTime ? 'aktiv' : 'nicht aktiv', ICON.lockTime, d.dischargeLockTime ? 'blue' : undefined],
    ['weather', 'Wetterbasiertes Laden', d.weatherCharging ? 'hält Kapazität zurück' : 'nicht aktiv', ICON.forecast, d.weatherCharging ? 'blue' : undefined],
  ]));

  if (wallboxes.length > 0) {
    categories.push(categoryOfGroups('wallbox', 'Wallbox', wallboxes.map((w) => [w.index, `Wallbox ${w.index}`, [
      ['charging', 'Fahrzeug', w.charging ? 'lädt' : 'lädt nicht', ICON.car, w.charging ? 'green' : undefined],
      ['plugged', 'Typ-2-Stecker', (w.type2Plugged ? 'gesteckt' : 'nicht gesteckt') + (w.type2Locked ? ', verriegelt' : ''), ICON.wallbox],
      ['released', 'Laden', w.stopped ? 'abgebrochen' : 'freigegeben', w.stopped ? ICON.stop : ICON.start, w.stopped ? 'red' : 'green'],
      ['mode', 'Betriebsart', w.solarMode ? 'Solarbetrieb' : 'Mischbetrieb', w.solarMode ? ICON.sun : ICON.mixed],
      ['phases', 'Phasen', w.onePhase ? '1-phasig' : '3-phasig', ICON.current],
      (w.schukoOn || w.schukoPlugged) && ['schuko', 'Schukosteckdose', [w.schukoOn ? 'an' : 'aus', w.schukoPlugged && 'gesteckt', w.schukoLocked && 'verriegelt'].filter(Boolean).join(', '), ICON.socket],
    ]])));
  }

  // String 3 wird laut Anleitung nicht verwendet.
  categories.push(categoryOfGroups('strings', 'PV-Strings', [0, 1].map((i) => [i + 1, `String ${i + 1}`, [
    ['power', 'Leistung', power(d.strings[i].power), ICON.pv, d.strings[i].power > 0 ? 'green' : undefined],
    ['voltage', 'Spannung', `${d.strings[i].voltage} V`, ICON.voltage],
    ['current', 'Strom', `${number(d.strings[i].current, 2)} A`, ICON.current],
  ]])));

  const meters = d.meters.filter((m) => METER_TYPES[m.type]);
  if (meters.length > 0) {
    categories.push(categoryOfGroups('meters', 'Leistungsmesser', meters.map((m) => [m.index, `${m.index}: ${METER_TYPES[m.type]}`, [
      ['sum', 'Summe', power(sum(m.phases)), ICON.meter],
      ...m.phases.map((value, p) => [`l${p + 1}`, `Phase L${p + 1}`, power(value), ICON.power]),
    ]])));
  }

  if (d.inverters.length > 0) {
    const phases = (values, digits, unit) => `${values.map((value) => number(value, digits)).join(' / ')} ${unit}`;
    categories.push(categoryOfGroups('inverters', 'Wechselrichter', d.inverters.map((v) => [v.index, v.index === 0 ? 'Wechselrichter' : `Zusatzwechselrichter ${v.index}`, [
      ['active', 'Wirkleistung', power(sum(v.activePower)), ICON.inverter],
      ['reactive', 'Blindleistung', `${sum(v.reactivePower)} var`, ICON.power],
      ['apparent', 'Scheinleistung', `${sum(v.apparentPower)} VA`, ICON.power],
      ['voltage', 'Spannung L1 / L2 / L3', phases(v.acVoltage, 1, 'V'), ICON.voltage],
      ['current', 'Strom L1 / L2 / L3', phases(v.acCurrent, 2, 'A'), ICON.current],
      ['frequency', 'Netzfrequenz', `${number(v.frequency, 2)} Hz`, ICON.grid],
      ['dc', 'DC-Leistung', power(sum(v.dcPower)), ICON.pv],
    ]])));
  }

  const alert = d.emergencyPower === 1 || d.emergencyPower === 4;
  const system = category('system', 'System', [
    connection,
    ['emergency', 'Notstrom', emergencyText(d.emergencyPower), alert ? ICON.warning : ICON.emergency, alert ? 'red' : undefined],
    ['emergencyPossible', 'Notstrom möglich', d.emergencyPossible ? 'ja' : 'nein', ICON.emergency, d.emergencyPossible ? 'green' : undefined],
    ['curtailed', 'Ausgangsleistung', d.curtailed ? 'abgeregelt' : 'nicht abgeregelt', d.curtailed ? ICON.warning : ICON.grid, d.curtailed ? 'red' : undefined],
    d.powerAvailable !== undefined && ['available', 'Leistungsabgabe', d.powerAvailable ? 'bereit' : 'nicht bereit', ICON.inverter, d.powerAvailable ? 'green' : 'red'],
    d.inverterMode !== undefined && ['mode', 'Betriebsmodus', d.inverterMode === 0 ? 'INIT' : d.inverterMode === 10 ? 'Leerlauf (Energiesparen)' : `${d.inverterMode}`, ICON.inverter],
    ['sgReady', 'SG-Ready-Status', `${d.sgReady}`, ICON.heatPump],
    ['model', 'Modell', d.model, ICON.info],
    ['serial', 'Seriennummer', d.serialNumber, ICON.info],
    ['firmware', 'Firmware', d.firmware, ICON.firmware],
  ]);
  // Bei einem Fehler steht die Kategorie mit der Meldung vorn, sonst am Ende.
  if (errorCode) categories.unshift(system);
  else categories.push(system);

  return JSON.stringify({ id, categories, update: true });
}

function errorText(errorCode) {
  if (!errorCode) return 'OK';
  if (errorCode === 20) return 'kein E3/DC Simple-Mode';
  return [4, 12, 13].includes(errorCode) ? `nicht erreichbar (${errorCode})` : `Fehler ${errorCode}`;
}

// Zahl mit Dezimalkomma
function number(value, digits) {
  return value.toFixed(digits).replace('.', ',');
}

function power(watts) {
  return Math.abs(watts) >= 1000 ? `${number(watts / 1000, 2)} kW` : `${Math.round(watts)} W`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Modbus TCP

async function connect() {
  try {
    return await net.connect({ host, port, timeout: 3 });
  } catch (error) {
    throw error.code === 'ETIMEDOUT' ? 13 : 12;
  }
}

// Sucht den Adress-Offset mit dem Magicbyte, wie in Kapitel 4.1 beschrieben: Register 40001 muss 0xE3DC liefern.
// Üblich ist -1. Ohne Magicbyte (z. B. SunSpec-Mode oder anderes Gerät) Fehler 20.
async function findOffset(conn) {
  if (node.state.offset !== undefined) return;
  for (const offset of [-1, 0, 1, -2, 2]) {
    try {
      const reply = await request(conn, pdu(3, 40001 + offset, 1));
      if (reply[1] === 2 && reply[2] === 0xe3 && reply[3] === 0xdc) {
        node.state.offset = offset;
        return;
      }
    } catch (error) {
      if (!isException(error)) throw error;
    }
  }
  throw 20;
}

// Liest count Register ab der Registernummer start (Funktion 03H). Gibt Lesefunktionen je Registernummer zurück.
async function readRegisters(conn, start, count) {
  const reply = await request(conn, pdu(3, start + node.state.offset, count));
  if (reply[1] !== 2 * count || reply.length < 2 + 2 * count) throw 5;
  const view = new DataView(reply.buffer, reply.byteOffset + 2);
  const u16 = (register) => view.getUint16(2 * (register - start));
  const s16 = (register) => view.getInt16(2 * (register - start));
  // 32 Bit aus zwei Registern, Zweierkomplement
  const s32 = (register) => {
    const [low, high] = lowWordFirst ? [u16(register), u16(register + 1)] : [u16(register + 1), u16(register)];
    return (high << 16) | low;
  };
  return { u16, s16, s32 };
}

// Wie readRegisters, aber null, wenn das Gerät die Register nicht kennt. Merkt sich das und fragt sie nicht mehr ab.
async function readOptional(conn, start, count) {
  const missing = (node.state.missing ??= {});
  const key = `${start}/${count}`;
  if (missing[key]) return null;
  try {
    return await readRegisters(conn, start, count);
  } catch (error) {
    if (!isException(error)) throw error;
    missing[key] = true;
    return null;
  }
}

// 1 bis 3: Das Gerät kennt die Funktion, die Adresse oder den Wert nicht.
function isException(error) {
  return error >= 1 && error <= 3;
}

// Funktionscode, Adresse und ein 16-Bit-Wert (03H: Anzahl)
function pdu(code, address, value) {
  const bytes = new Uint8Array(5);
  const view = new DataView(bytes.buffer);
  bytes[0] = code;
  view.setUint16(1, address);
  view.setUint16(3, value);
  return bytes;
}

// Eine Modbus-TCP-Transaktion auf einer offenen Verbindung. Wirft einen Fehler-Code (Zahl) wie der Modbus-Baustein:
// 1 bis 3 Exception des Geräts, 4 keine Antwort, 5 ungültige Antwort, 11 unbekannter Fehler,
// 12 keine Verbindung, 13 Zeitüberschreitung beim Verbinden.
async function request(conn, body) {
  try {
    const id = (node.state.transaction = ((node.state.transaction ?? 0) + 1) & 0xffff);
    const frame = new Uint8Array(7 + body.length);
    const view = new DataView(frame.buffer);
    view.setUint16(0, id); // Transaction-ID
    view.setUint16(2, 0); // Protokoll-ID
    view.setUint16(4, body.length + 1); // Länge: Unit-ID und PDU
    frame[6] = unitId;
    frame.set(body, 7);
    await conn.write(frame);

    const header = new DataView((await conn.read(7)).buffer);
    const length = header.getUint16(4);
    if (header.getUint16(0) !== id || length < 3 || length > 254) throw 5;
    const reply = await conn.read(length - 1);
    if (reply[0] === (body[0] | 0x80)) throw isException(reply[1]) ? reply[1] : 11; // Exception des Geräts
    if (reply[0] !== body[0]) throw 5;
    return reply;
  } catch (error) {
    if (typeof error === 'number' || !error.code) throw error;
    throw error.code === 'ETIMEDOUT' ? 4 : 5;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Ablauf (am Ende, damit die Tabellen oben schon definiert sind)

if (!node.timers.includes('poll')) node.every(Math.max(interval, 5000), 'poll');
if (node.trigger === 'request') return;
if (node.trigger === 'input' && !(node.changed.includes('read') && read)) return;

try {
  node.state.data = await poll();
  node.state.errorCode = 0;
} catch (error) {
  if (typeof error !== 'number') throw error;
  node.state.errorCode = error;
}
return changedOnly({ ...outputs(node.state.data), status: statusJson(node.state.data, node.state.errorCode), errorCode: node.state.errorCode });
