// @templateName Sungrow Hybridwechselrichter steuern
// @templateName.en Sungrow hybrid inverter control
// @category Energie
// @category.en Energy
// @version 1.0
//
// Steuert einen Sungrow-Hybridwechselrichter der SH-Serie (SH-RS, SH-RT, SH-T) über Modbus TCP nach dem Protokoll
// "Communication Protocol of Residential Hybrid Inverter" V1.1.4: Energiemanagement-Modus, Laden und Entladen der
// Batterie, SOC-Grenzen, Notstromreserve, Einspeisebegrenzung, Lade- und Entladeleistung, Start und Stopp.
// Jeder neue Wert an einem Eingang wird sofort geschrieben; Eingänge ohne Verbindung werden nie geschrieben.
// Nach dem Schreiben, beim Start der Logik und bei einem true an refresh liest das Skript die Einstellungen zurück
// (Ausgänge ...Actual). errorCode: 0 = ok, sonst die Fehler-Codes des Modbus-Bausteins (siehe Funktion request).
//
// emsMode: 0 Eigenverbrauch (Standard), 2 Zwangsmodus, 3 externes EMS, 4 VPP.
// batteryPower in W: > 0 laden, < 0 entladen, 0 stoppen. Wirkt nur im Zwangsmodus (emsMode 2). Mit dem Parameter
// autoForced = true schaltet das Skript dafür selbst um: ein Wert ungleich 0 setzt den Zwangsmodus, 0 zurück auf
// Eigenverbrauch. Im externen EMS (3) erwartet der Wechselrichter regelmäßige Befehle innerhalb der eingestellten
// Heartbeat-Zeit (Register 13080), sonst fällt er zurück.
// maxSoc, minSoc, backupSoc in %; exportLimit, maxChargePower, maxDischargePower in W.
// run: true startet, false stoppt den Wechselrichter.
//
// @inputs 11
// @params 4
// @outputs 11
// @input1 emsMode: integer = 0 [0..4]
// @input2 batteryPower: number = 0
// @input3 maxSoc: number = 100 [50..100]
// @input4 minSoc: number = 5 [0..50]
// @input5 backupSoc: number = 10 [0..100]
// @input6 exportLimit: number = 0 [0..65535]
// @input7 exportLimitOn: bool = false
// @input8 maxChargePower: number = 5000 [10..10600]
// @input9 maxDischargePower: number = 5000 [10..10600]
// @input10 run: bool = true
// @input11 refresh: bool = false
// @param1 host: string = "192.168.1.30"
// @param2 port: integer = 502 [1..65535]
// @param3 unitId: integer = 1 [0..247]
// @param4 autoForced: bool = false
// @output1 emsModeActual: integer
// @output2 batteryPowerActual: number
// @output3 maxSocActual: number
// @output4 minSocActual: number
// @output5 backupSocActual: number
// @output6 exportLimitActual: number
// @output7 exportLimitOnActual: bool
// @output8 maxChargePowerActual: number
// @output9 maxDischargePowerActual: number
// @output10 runActual: bool
// @output11 errorCode: integer

// Halteregister (Tabelle 3.2), Protokolladressen (Registeradresse + 1)
const REG = {
  run: 13000, // 0xCF Start, 0xCE Stopp
  emsMode: 13050,
  command: 13051, // 0xAA Laden, 0xBB Entladen, 0xCC Stopp
  power: 13052, // W
  maxSoc: 13058, // 0,1 %
  minSoc: 13059, // 0,1 %
  exportLimit: 13074, // W
  exportLimitOn: 13087, // 0xAA ein, 0x55 aus
  backupSoc: 13100, // %
  maxChargePower: 33047, // 0,01 kW
  maxDischargePower: 33048, // 0,01 kW
};
const CHARGE = 0xaa;
const DISCHARGE = 0xbb;
const STOP = 0xcc;
const ON = 0xaa;
const OFF = 0x55;

// Die Schreibaufträge für die geänderten Eingänge: [Protokolladresse, Registerwert], in dieser Reihenfolge.
function writesFor(changed) {
  const writes = [];
  if (changed.includes('emsMode')) {
    if (![0, 2, 3, 4].includes(emsMode)) throw new Error(`emsMode ${emsMode} gibt es nicht (0, 2, 3 oder 4)`);
    writes.push([REG.emsMode, emsMode]);
  }
  if (changed.includes('batteryPower')) {
    if (!Number.isFinite(batteryPower)) throw new Error('batteryPower ist keine Zahl');
    const watts = Math.min(Math.round(Math.abs(batteryPower)), 0xffff);
    if (autoForced && !changed.includes('emsMode')) writes.push([REG.emsMode, watts === 0 ? 0 : 2]);
    if (watts === 0) {
      writes.push([REG.command, STOP]);
    } else {
      writes.push([REG.power, watts]);
      writes.push([REG.command, batteryPower > 0 ? CHARGE : DISCHARGE]);
    }
  }
  if (changed.includes('maxSoc')) writes.push([REG.maxSoc, Math.round(maxSoc * 10)]);
  if (changed.includes('minSoc')) writes.push([REG.minSoc, Math.round(minSoc * 10)]);
  if (changed.includes('backupSoc')) writes.push([REG.backupSoc, Math.round(backupSoc)]);
  if (changed.includes('exportLimit')) writes.push([REG.exportLimit, Math.round(exportLimit)]);
  if (changed.includes('exportLimitOn')) writes.push([REG.exportLimitOn, exportLimitOn ? ON : OFF]);
  if (changed.includes('maxChargePower')) writes.push([REG.maxChargePower, Math.round(maxChargePower / 10)]);
  if (changed.includes('maxDischargePower')) writes.push([REG.maxDischargePower, Math.round(maxDischargePower / 10)]);
  if (changed.includes('run')) writes.push([REG.run, run ? 0xcf : 0xce]);
  return writes;
}

// Liest die Einstellungen zurück. Register, die das Gerät nicht kennt (Exception), bleiben ohne Wert, ihre Ausgänge
// unverändert.
async function readBack(conn) {
  const result = {};
  const read = async (address, count) => {
    try {
      const reply = await request(conn, pdu(3, address - 1, count));
      if (reply[1] < 2 * count) throw 5;
      const view = new DataView(reply.buffer, reply.byteOffset + 2);
      return (a) => view.getUint16(2 * (a - address));
    } catch (error) {
      if (error >= 1 && error <= 3) return null;
      throw error;
    }
  };

  let r = await read(REG.run, 1);
  if (r) result.runActual = r(REG.run) === 0xcf;
  r = await read(REG.emsMode, 3);
  if (r) {
    result.emsModeActual = r(REG.emsMode);
    const command = r(REG.command);
    result.batteryPowerActual = command === CHARGE ? r(REG.power) : command === DISCHARGE ? -r(REG.power) : 0;
  }
  r = await read(REG.maxSoc, 2);
  if (r) {
    result.maxSocActual = r(REG.maxSoc) / 10;
    result.minSocActual = r(REG.minSoc) / 10;
  }
  r = await read(REG.exportLimit, 1);
  if (r) result.exportLimitActual = r(REG.exportLimit);
  r = await read(REG.exportLimitOn, 1);
  if (r) result.exportLimitOnActual = r(REG.exportLimitOn) === ON;
  r = await read(REG.backupSoc, 1);
  if (r) result.backupSocActual = r(REG.backupSoc);
  r = await read(REG.maxChargePower, 2);
  if (r) {
    result.maxChargePowerActual = r(REG.maxChargePower) * 10;
    result.maxDischargePowerActual = r(REG.maxDischargePower) * 10;
  }
  return result;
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

// Funktionscode, Registeradresse und ein 16-Bit-Wert (FC3: Anzahl, FC6: Wert)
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
    if (reply[0] === (body[0] | 0x80)) throw reply[1] <= 3 ? reply[1] : 11; // Exception des Geräts
    if (reply[0] !== body[0]) throw 5;
    return reply;
  } catch (error) {
    if (typeof error === 'number' || !error.code) throw error;
    throw error.code === 'ETIMEDOUT' ? 4 : 5;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Ablauf

if (node.trigger === 'input') {
  if (node.changed.length === 1 && node.changed[0] === 'refresh' && !refresh) return;
} else if (node.trigger !== 'startup') {
  return;
}

const writes = node.trigger === 'input' ? writesFor(node.changed) : [];
try {
  const conn = await connect();
  try {
    for (const [address, value] of writes) await request(conn, pdu(6, address - 1, value));
    return { ...(await readBack(conn)), errorCode: 0 };
  } finally {
    conn.close();
  }
} catch (error) {
  if (typeof error === 'number') return { errorCode: error };
  throw error;
}
