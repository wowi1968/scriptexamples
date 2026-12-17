// @templateName E3/DC Hauskraftwerk steuern
// @templateName.en E3/DC home power station control
// @category Energie
// @category.en Energy
// @version 1.0
//
// Steuert ein E3/DC Hauskraftwerk über Modbus TCP im E3/DC Simple-Mode nach der Anleitung "Modbus/TCP-Schnittstelle"
// V2.90: Laden und Entladen der Batterie, Einspeisebegrenzung, Wirk- und Blindleistung, Betriebsmodus, eine Wallbox.
// Beim Start der Logik schreibt das Skript nichts. Danach schreibt es neue Werte sofort und wiederholt die Vorgaben,
// deren Eingang ...On true ist, im Abstand von repeat: Ohne Wiederholung kehrt das Gerät nach 30 Sekunden zum normalen
// Regelbetrieb zurück, also auch, wenn die Logik oder die Verbindung ausfällt.
//
// batteryPower mit batteryOn: > 0 laden (bei zu wenig PV aus dem Netz), < 0 entladen, 0 weder noch. In W
// (Register 40197), mit batteryInPercent = true in % (40210). batteryOn = false beendet die Fernsteuerung sofort.
// feedInLimit mit feedInLimitOn: größte Einspeiseleistung ins Netz in W (40186).
// activeLimit mit activeLimitOn: Wirkleistung des Wechselrichters in % (40192), ohne Rücksicht auf den Hausverbrauch.
// activeFallback in %, activeTimeout in s: Rückfallwert und Zeit bis dahin (40193, 40194); Zeit 0: kein Rückfall.
// reactivePower mit reactiveOn, je nach Parameter reactiveMode: 1 = Q in var (40189), 2 = cos(phi) mit Betrag 0,4 bis 1,
// negativ kapazitiv, positiv induktiv (40190), 3 = Q in % (40191). Rückfall wie oben: reactiveFallback (40195),
// reactiveTimeout (40196). repeat muss kürzer sein als diese Zeiten.
// inverterMode: 0 normal, 10 Leerlauf zum Energiesparen (40200).
// wallboxSolar: true Solarbetrieb, false Mischbetrieb. wallboxStop: true Laden abbrechen, false freigeben.
// wallboxOnePhase: true eine Phase, false drei Phasen. Parameter wallbox: Nummer 0 bis 7 (40088 bis 40095).
// refresh: true liest die Einstellungen zurück (Ausgänge ...Actual).
// errorCode: 0 = ok, 20 = kein E3/DC Simple-Mode (Magicbyte fehlt, es wird nichts geschrieben), 21 = Wallbox nicht
// vorhanden, 22 = ungültiger Wert an inverterMode oder reactivePower, sonst die Fehler-Codes des Modbus-Bausteins
// (siehe Funktion request; 2: Das Gerät kennt das Register nicht, z. B. ältere Firmware).
// Wirk- und Blindleistung sind für Vorgaben des Netzbetreibers da: nur in Absprache mit der Elektrofachkraft verwenden.
//
// @inputs 17
// @params 9
// @outputs 14
// @input1 batteryPower: number = 0 [-100000..100000]
// @input2 batteryOn: bool = false
// @input3 feedInLimit: number = 0 [0..1000000]
// @input4 feedInLimitOn: bool = false
// @input5 activeLimit: number = 100 [0..100]
// @input6 activeLimitOn: bool = false
// @input7 activeFallback: number = 100 [0..100]
// @input8 activeTimeout: integer = 30 [0..65535]
// @input9 reactivePower: number = 0 [-32768..32767]
// @input10 reactiveOn: bool = false
// @input11 reactiveFallback: number = 100 [0..100]
// @input12 reactiveTimeout: integer = 30 [0..65535]
// @input13 inverterMode: integer = 0 [0..10]
// @input14 wallboxSolar: bool = true
// @input15 wallboxStop: bool = false
// @input16 wallboxOnePhase: bool = false
// @input17 refresh: bool = false
// @param1 host: string = "192.168.1.40"
// @param2 port: integer = 502 [1..65535]
// @param3 unitId: integer = 1 [0..255]
// @param4 repeat: timespan = 10s
// @param5 wallbox: integer = 0 [0..7]
// @param6 batteryInPercent: bool = false
// @param7 reactiveMode: integer = 1 [1..3]
// @param8 lowWordFirst: bool = true
// @param9 writeMultiple: bool = false
// @output1 errorCode: integer
// @output2 remoteActive: bool
// @output3 feedInLimitActual: integer
// @output4 activeTimeoutActual: integer
// @output5 reactiveTimeoutActual: integer
// @output6 batteryRemoteOffActual: bool
// @output7 inverterModeSet: integer
// @output8 inverterModeActual: integer
// @output9 wallboxAvailable: bool
// @output10 wallboxSolarActual: bool
// @output11 wallboxStopActual: bool
// @output12 wallboxOnePhaseActual: bool
// @output13 wallboxCharging: bool
// @output14 wallboxPlugged: bool

// Registernummern der Anleitung
const REG = {
  wallbox: 40088, // WallBox_0_CTRL bis WallBox_7_CTRL
  feedInLimit: 40186, // Int32, W
  reactiveVar: 40189, // var
  reactiveCosPhi: 40190, // -600 (0,4 kapazitiv) bis +600 (0,4 induktiv)
  reactivePercent: 40191, // 0,1 % Sn
  activeLimit: 40192, // 0,1 % Pmax
  activeFallback: 40193, // 0,1 % Pmax
  activeTimeout: 40194, // s
  reactiveFallback: 40195, // 0,1 % Sn
  reactiveTimeout: 40196, // s
  batteryPower: 40197, // Int32, W
  batteryRemoteOff: 40199, // 1: Fernsteuerung beenden
  inverterMode: 40200,
  inverterModeActual: 40201,
  batteryPercent: 40210, // Int32, 0,1 %
};
// Bits in WallBox_X_CTRL, die sich schalten lassen
const WALLBOX_BITS = { wallboxSolar: 1, wallboxStop: 2, wallboxOnePhase: 12 };

// ---------------------------------------------------------------------------------------------------------------------
// Schreiben

// Die Schreibaufträge { register, value, is32Bit } dieses Laufs; ein ungültiger Wert ist { error }.
// Eingeschaltete Vorgaben (...On) werden bei einem neuen Wert und bei jeder Wiederholung geschrieben.
function writesFor() {
  const writes = [];
  const add = (register, value, is32Bit = false) => writes.push({ register, value: Math.round(value), is32Bit });
  const isDue = (...names) => node.trigger === 'timer' || names.some(isNew);

  if (batteryOn && isDue('batteryOn', 'batteryPower')) {
    if (!node.state.batteryStarted) add(REG.batteryRemoteOff, 0);
    if (batteryInPercent) add(REG.batteryPercent, limit(batteryPower, -100, 100) * 10, true);
    else add(REG.batteryPower, batteryPower, true);
  }
  if (!batteryOn && isNew('batteryOn')) add(REG.batteryRemoteOff, 1);

  if (isNew('activeFallback')) add(REG.activeFallback, activeFallback * 10);
  if (isNew('activeTimeout')) add(REG.activeTimeout, activeTimeout);
  if (isNew('reactiveFallback')) add(REG.reactiveFallback, reactiveFallback * 10);
  if (isNew('reactiveTimeout')) add(REG.reactiveTimeout, reactiveTimeout);

  if (feedInLimitOn && isDue('feedInLimitOn', 'feedInLimit')) add(REG.feedInLimit, feedInLimit, true);
  if (activeLimitOn && isDue('activeLimitOn', 'activeLimit')) add(REG.activeLimit, activeLimit * 10);
  if (reactiveOn && isDue('reactiveOn', 'reactivePower')) {
    const cosPhi = Math.abs(reactivePower);
    if (reactiveMode === 1) add(REG.reactiveVar, reactivePower);
    else if (reactiveMode === 3) add(REG.reactivePercent, limit(reactivePower, -100, 100) * 10);
    else if (cosPhi >= 0.4 && cosPhi <= 1) add(REG.reactiveCosPhi, Math.sign(reactivePower) * (1 - cosPhi) * 1000);
    else writes.push({ error: 22 });
  }

  if (isNew('inverterMode')) {
    if (inverterMode === 0 || inverterMode === 10) add(REG.inverterMode, inverterMode);
    else writes.push({ error: 22 });
  }
  return writes;
}

// Führt die Schreibaufträge aus. Lehnt das Gerät einen ab, folgen die anderen trotzdem: Eine Vorgabe, die regelmäßig
// wiederholt werden muss, darf nicht an einer anderen scheitern. Gibt den ersten Fehler-Code zurück, sonst 0.
async function writeAll(conn, writes) {
  let errorCode = 0;
  const attempt = async (action) => {
    try {
      await action();
      return true;
    } catch (error) {
      if (typeof error !== 'number' || (error < 20 && !isException(error))) throw error;
      errorCode ||= error;
      return false;
    }
  };
  for (const item of writes) {
    const ok = await attempt(() => write(conn, item));
    if (ok && item.register === REG.batteryRemoteOff) node.state.batteryStarted = item.value === 0;
  }
  await attempt(() => writeWallbox(conn));
  return errorCode;
}

async function write(conn, { register, value, is32Bit, error }) {
  if (error) throw error;
  const address = register + node.state.offset;
  if (!is32Bit) {
    await request(conn, pdu(6, address, value & 0xffff));
    return;
  }
  const low = value & 0xffff;
  const high = (value >> 16) & 0xffff;
  const words = lowWordFirst ? [low, high] : [high, low];
  if (writeMultiple) {
    // Funktion 10H schreibt beide Register auf einmal. Sie steht nicht in der Anleitung.
    const body = new Uint8Array(10);
    const view = new DataView(body.buffer);
    body[0] = 0x10;
    view.setUint16(1, address);
    view.setUint16(3, 2);
    body[5] = 4;
    view.setUint16(6, words[0]);
    view.setUint16(8, words[1]);
    await request(conn, body);
    return;
  }
  // Laut Anleitung gibt es zum Schreiben von Registern nur Funktion 06H: die beiden Register nacheinander.
  await request(conn, pdu(6, address, words[0]));
  await request(conn, pdu(6, address + 1, words[1]));
}

// Schaltet die Bits der geänderten Wallbox-Eingänge: Register lesen, Bits ändern, zurückschreiben (Funktion 06H).
// Die Anleitung nennt für die Bits Funktion 05H, aber nicht, welche Adresse ein Bit dort hat.
async function writeWallbox(conn) {
  const wanted = { wallboxSolar, wallboxStop, wallboxOnePhase };
  const names = Object.keys(WALLBOX_BITS).filter(isNew);
  if (names.length === 0) return;
  const register = REG.wallbox + wallbox;
  const current = (await readRegisters(conn, register, 1)).u16(register);
  if (!(current & 1)) throw 21;
  let ctrl = current;
  for (const name of names) {
    const mask = 1 << WALLBOX_BITS[name];
    ctrl = wanted[name] ? ctrl | mask : ctrl & ~mask;
  }
  if (ctrl !== current) await write(conn, { register, value: ctrl });
}

function isNew(name) {
  return node.trigger === 'input' && node.changed.includes(name);
}

function limit(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

// ---------------------------------------------------------------------------------------------------------------------
// Zurücklesen

// Register, die das Gerät nicht kennt, bleiben ohne Wert, ihre Ausgänge unverändert.
async function readBack(conn) {
  const register = REG.wallbox + wallbox;
  const ctrl = (await readOptional(conn, register, 1))?.u16(register);
  const bit = (number) => (ctrl === undefined ? undefined : ((ctrl >> number) & 1) === 1);
  const remoteOff = (await readOptional(conn, REG.batteryRemoteOff, 1))?.u16(REG.batteryRemoteOff);
  const mode = await readOptional(conn, REG.inverterMode, 2);
  return {
    feedInLimitActual: (await readOptional(conn, REG.feedInLimit, 2))?.s32(REG.feedInLimit),
    activeTimeoutActual: (await readOptional(conn, REG.activeTimeout, 1))?.u16(REG.activeTimeout),
    reactiveTimeoutActual: (await readOptional(conn, REG.reactiveTimeout, 1))?.u16(REG.reactiveTimeout),
    batteryRemoteOffActual: remoteOff === undefined ? undefined : remoteOff === 1,
    inverterModeSet: mode?.s16(REG.inverterMode),
    inverterModeActual: mode?.s16(REG.inverterModeActual),
    wallboxAvailable: bit(0),
    wallboxSolarActual: bit(1),
    wallboxStopActual: bit(2),
    wallboxOnePhaseActual: bit(12),
    wallboxCharging: bit(3),
    wallboxPlugged: bit(5),
  };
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

// Funktionscode, Adresse und ein 16-Bit-Wert (03H: Anzahl, 06H: Wert)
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
// Ablauf

if (node.trigger === 'request') return;
if (node.trigger === 'input' && node.changed.length === 1 && isNew('refresh') && !refresh) return;

// Wiederholen, solange eine Vorgabe eingeschaltet ist; nach einem Neustart erst, wenn ein Eingang einen Wert erhält.
const remoteActive = node.trigger !== 'startup' && (batteryOn || feedInLimitOn || activeLimitOn || reactiveOn);
if (!remoteActive) node.cancel('repeat');
else if (!node.timers.includes('repeat')) node.every(limit(repeat, 1000, 25000), 'repeat');
if (!batteryOn) node.state.batteryStarted = false;

try {
  const conn = await connect();
  try {
    await findOffset(conn);
    const errorCode = await writeAll(conn, writesFor());
    const actual = node.trigger === 'timer' ? {} : await readBack(conn);
    return { ...actual, errorCode, remoteActive };
  } finally {
    conn.close();
  }
} catch (error) {
  if (typeof error === 'number') return { errorCode: error, remoteActive };
  throw error;
}
