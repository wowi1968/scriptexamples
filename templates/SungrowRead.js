// @templateName Sungrow Hybridwechselrichter lesen
// @templateName.en Sungrow hybrid inverter read
// @category Energie
// @category.en Energy
// @version 1.0
//
// Liest einen Sungrow-Hybridwechselrichter der SH-Serie (SH-RS, SH-RT, SH-T) über Modbus TCP nach dem Protokoll
// "Communication Protocol of Residential Hybrid Inverter" V1.1.4: Leistungen, Batterie, Energien, Betriebszustand und
// Störungen, dazu einen JSON-Text für die Multi-Statusanzeige (Ausgang status).
// Liest beim Start der Logik, dann im Abstand von interval und bei einem true an read. Ausgänge erhalten nur
// geänderte Werte. Leistungen in W, Energien in kWh. Vorzeichen: gridPower > 0 Einspeisung, < 0 Netzbezug;
// batteryPower > 0 Laden, < 0 Entladen. errorCode: 0 = ok, sonst die Fehler-Codes des Modbus-Bausteins
// (siehe Funktion request); die übrigen Ausgänge behalten dann ihren Wert.
// Der Wechselrichter braucht Modbus TCP (LAN-Anschluss oder WiNet-S mit aktueller Firmware), Port 502, Unit-ID 1.
//
// @inputs 1
// @params 4
// @outputs 29
// @input1 read: bool = false
// @param1 host: string = "192.168.1.30"
// @param2 port: integer = 502 [1..65535]
// @param3 unitId: integer = 1 [0..247]
// @param4 interval: timespan = 30s
// @output1 status: string
// @output2 runningState: integer
// @output3 runningStateText: string
// @output4 pvPower: number
// @output5 loadPower: number
// @output6 gridPower: number
// @output7 batteryPower: number
// @output8 batterySoc: number
// @output9 batterySoh: number
// @output10 batteryVoltage: number
// @output11 batteryTemperature: number
// @output12 activePower: number
// @output13 dailyPvEnergy: number
// @output14 totalPvEnergy: number
// @output15 dailyExportEnergy: number
// @output16 totalExportEnergy: number
// @output17 dailyImportEnergy: number
// @output18 totalImportEnergy: number
// @output19 dailyChargeEnergy: number
// @output20 dailyDischargeEnergy: number
// @output21 selfConsumption: number
// @output22 insideTemperature: number
// @output23 gridFrequency: number
// @output24 powerFlow: integer
// @output25 fault: bool
// @output26 faults: string
// @output27 deviceType: string
// @output28 serialNumber: string
// @output29 errorCode: integer

// Icon-Nummern der Multi-Statusanzeige (IconId aus dem GPA-Icon-Katalog, 0: kein Icon).
const ICON = {
  inverter: 873, // Wechselrichter
  commError: 270, // Technikfehler
  fault: 177, // Fehler
  noFault: 320, // Grüner Haken
  temperature: 926, // Temperatur
  frequency: 900, // Leistungsmesser
  pv: 536, // Photovoltaik
  load: 63, // Haus
  grid: 971, // Stromnetz
  battery: 883, // Batteriespeicher
  soc: 419, // Batterie
  socLow: 420, // Batteriestatus kritisch
  soh: 76, // Herz
  voltage: 902, // Spannung
  energyIn: 768, // Energiezufuhr
  energyOut: 769, // Energieausgang
  selfConsumption: 879, // Energiefluss
  meter: 773, // Zähler
};

// ---------------------------------------------------------------------------------------------------------------------
// Lesen

// Liest alle Register über eine Verbindung und gibt die Messwerte zurück. Die Adressen sind die des Protokolls
// (Registeradresse + 1), wie in der Tabelle 3.1; alle mit Funktionscode 4 (Eingangsregister).
async function poll() {
  const conn = await connect();
  try {
    // Typ und Seriennummer ändern sich nicht: nur einmal lesen.
    if (!node.state.device) {
      const r = await readRegisters(conn, 4990, 13, true);
      node.state.device = r ? { serialNumber: text(r, 4990, 10), typeCode: r.u16(5000), nominalPower: r.u16(5001) * 100 } : {};
    }
    const a = await readRegisters(conn, 5003, 34);
    const b = await readRegisters(conn, 13000, 50);
    const c = await readRegisters(conn, 13050, 30, true); // Störungen: nicht jedes Gerät kennt alle Register

    const flow = b.u16(13001);
    const batteryPower = b.u16(13022);
    return {
      ...node.state.device,
      runningState: b.u16(13000),
      powerFlow: flow,
      pvPower: a.u32(5017),
      loadPower: b.s32(13008),
      gridPower: b.s32(13010),
      // 13022 hat kein Vorzeichen; die Richtung steht im Energiefluss (Bit 1 Laden, Bit 2 Entladen).
      batteryPower: flow & 0b100 ? -batteryPower : batteryPower,
      batteryVoltage: b.u16(13020) / 10,
      batterySoc: b.u16(13023) / 10,
      batterySoh: b.u16(13024) / 10,
      batteryTemperature: b.s16(13025) / 10,
      activePower: b.s32(13034),
      dailyPvEnergy: b.u16(13002) / 10,
      totalPvEnergy: b.u32(13003) / 10,
      dailyExportEnergy: b.u16(13045) / 10,
      totalExportEnergy: b.u32(13046) / 10,
      dailyImportEnergy: b.u16(13036) / 10,
      totalImportEnergy: b.u32(13037) / 10,
      dailyChargeEnergy: b.u16(13040) / 10,
      dailyDischargeEnergy: b.u16(13026) / 10,
      selfConsumption: b.u16(13029) / 10,
      insideTemperature: a.s16(5008) / 10,
      gridFrequency: a.u16(5036) / 10,
      faultList: c ? activeFaults(c) : null,
    };
  } finally {
    conn.close();
  }
}

// Liest count Register ab der Protokolladresse start. Gibt Lesefunktionen je Protokolladresse zurück.
// optional: Eine Exception des Geräts (z. B. unbekannte Adresse) gibt null statt eines Fehlers.
async function readRegisters(conn, start, count, optional = false) {
  let reply;
  try {
    reply = await request(conn, pdu(4, start - 1, count));
  } catch (error) {
    if (optional && error >= 1 && error <= 3) return null;
    throw error;
  }
  if (reply[1] < 2 * count) throw 5;
  const view = new DataView(reply.buffer, reply.byteOffset + 2);
  const u16 = (address) => view.getUint16(2 * (address - start));
  const s16 = (address) => view.getInt16(2 * (address - start));
  // 32 Bit: niederwertiges Wort zuerst ("little-endian for double-word data").
  const u32 = (address) => u16(address) + u16(address + 1) * 0x10000;
  const s32 = (address) => (u32(address) | 0);
  return { u16, s16, u32, s32 };
}

// UTF-8-Text aus count Registern, ohne die Nullen am Ende.
function text(r, start, count) {
  let result = '';
  for (let i = 0; i < count; i++) {
    const word = r.u16(start + i);
    for (const code of [word >> 8, word & 0xff]) if (code) result += String.fromCharCode(code);
  }
  return result.trim();
}

// ---------------------------------------------------------------------------------------------------------------------
// Ausgänge

function outputs(d) {
  if (!d) return {};
  const faultList = d.faultList ?? [];
  return {
    runningState: d.runningState,
    runningStateText: stateText(d.runningState),
    pvPower: d.pvPower,
    loadPower: d.loadPower,
    gridPower: d.gridPower,
    batteryPower: d.batteryPower,
    batterySoc: d.batterySoc,
    batterySoh: d.batterySoh,
    batteryVoltage: d.batteryVoltage,
    batteryTemperature: d.batteryTemperature,
    activePower: d.activePower,
    dailyPvEnergy: d.dailyPvEnergy,
    totalPvEnergy: d.totalPvEnergy,
    dailyExportEnergy: d.dailyExportEnergy,
    totalExportEnergy: d.totalExportEnergy,
    dailyImportEnergy: d.dailyImportEnergy,
    totalImportEnergy: d.totalImportEnergy,
    dailyChargeEnergy: d.dailyChargeEnergy,
    dailyDischargeEnergy: d.dailyDischargeEnergy,
    selfConsumption: d.selfConsumption,
    insideTemperature: d.insideTemperature,
    gridFrequency: d.gridFrequency,
    powerFlow: d.powerFlow,
    fault: faultList.length > 0 || isFaultState(d.runningState),
    faults: faultList.join('; '),
    deviceType: DEVICE_TYPES[d.typeCode] ?? (d.typeCode === undefined ? '' : `0x${d.typeCode.toString(16).toUpperCase()}`),
    serialNumber: d.serialNumber ?? '',
  };
}

// Nur die Werte, die sich seit dem letzten Lauf geändert haben (weniger Telegramme).
function changedOnly(values) {
  const result = {};
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined || last[name] === value) continue;
    last[name] = value;
    result[name] = value;
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// Multi-Statusanzeige: eine Kategorie je Bereich, IDs aus node.id

function statusJson(d, errorCode) {
  const id = `sungrow-${node.id}`;
  // Eine Kategorie (Schaltfläche) mit einer Gruppe; IDs fest aus Kategorie und Zeile abgeleitet.
  const category = (key, name, values, badge = 0) => {
    const result = {
      id: `${id}-${key}`,
      name,
      group: {
        id: `${id}-${key}-group`,
        name,
        values: values.map(([suffix, label, value, icon, color]) => ({ id: `${id}-${key}-${suffix}`, name: label, value, icon, color, hide: false })),
      },
      update: true,
    };
    if (badge) result.badge = { id: `${id}-${key}-badge`, count: badge };
    return result;
  };

  const categories = [];
  const stateValues = [];
  if (errorCode) stateValues.push(['comm', 'Verbindung', `Fehler ${errorCode}`, ICON.commError, 'red']);
  const faultCount = d?.faultList?.length ?? 0;
  if (d) {
    const faultList = d.faultList ?? [];
    const faulty = faultList.length > 0 || isFaultState(d.runningState);
    stateValues.push(['state', 'Betriebszustand', stateText(d.runningState), ICON.inverter, faulty ? 'red' : isRunning(d.runningState) ? 'green' : undefined]);
    stateValues.push(['faults', 'Störungen', faultList.length ? faultList.slice(0, 3).join(', ') + (faultList.length > 3 ? ' …' : '') : 'keine', faultList.length ? ICON.fault : ICON.noFault, faultList.length ? 'red' : undefined]);
    stateValues.push(['temp', 'Temperatur', `${number(d.insideTemperature, 1)} °C`, ICON.temperature]);
    stateValues.push(['freq', 'Netzfrequenz', `${number(d.gridFrequency, 1)} Hz`, ICON.frequency]);

    categories.push(category('power', 'Leistung', [
      ['pv', 'PV', power(d.pvPower), ICON.pv, d.pvPower > 0 ? 'green' : undefined],
      ['load', 'Hausverbrauch', power(d.loadPower), ICON.load],
      ['grid', d.gridPower >= 0 ? 'Einspeisung' : 'Netzbezug', power(Math.abs(d.gridPower)), ICON.grid, d.gridPower < 0 ? 'red' : d.gridPower > 0 ? 'green' : undefined],
      ['battery', d.batteryPower >= 0 ? 'Batterie laden' : 'Batterie entladen', power(Math.abs(d.batteryPower)), ICON.battery, d.batteryPower > 0 ? 'green' : d.batteryPower < 0 ? 'blue' : undefined],
      ['soc', 'Ladezustand', `${number(d.batterySoc, 0)} %`, d.batterySoc < 10 ? ICON.socLow : ICON.soc, d.batterySoc < 10 ? 'red' : undefined],
    ]));
    categories.push(category('battery', 'Batterie', [
      ['soc', 'Ladezustand', `${number(d.batterySoc, 1)} %`, ICON.soc],
      ['soh', 'Gesundheitszustand', `${number(d.batterySoh, 1)} %`, ICON.soh],
      ['voltage', 'Spannung', `${number(d.batteryVoltage, 1)} V`, ICON.voltage],
      ['temp', 'Temperatur', `${number(d.batteryTemperature, 1)} °C`, ICON.temperature],
      ['charge', 'Geladen heute', `${number(d.dailyChargeEnergy, 1)} kWh`, ICON.energyIn],
      ['discharge', 'Entladen heute', `${number(d.dailyDischargeEnergy, 1)} kWh`, ICON.energyOut],
    ]));
    categories.push(category('today', 'Energie heute', [
      ['pv', 'PV-Ertrag', `${number(d.dailyPvEnergy, 1)} kWh`, ICON.pv],
      ['export', 'Einspeisung', `${number(d.dailyExportEnergy, 1)} kWh`, ICON.energyOut],
      ['import', 'Netzbezug', `${number(d.dailyImportEnergy, 1)} kWh`, ICON.energyIn],
      ['self', 'Eigenverbrauch', `${number(d.selfConsumption, 1)} %`, ICON.selfConsumption],
    ]));
    categories.push(category('total', 'Energie gesamt', [
      ['pv', 'PV-Ertrag', `${number(d.totalPvEnergy, 0)} kWh`, ICON.meter],
      ['export', 'Einspeisung', `${number(d.totalExportEnergy, 0)} kWh`, ICON.meter],
      ['import', 'Netzbezug', `${number(d.totalImportEnergy, 0)} kWh`, ICON.meter],
    ]));
  }
  categories.unshift(category('state', 'Wechselrichter', stateValues, faultCount));

  const result = { id, categories, update: !!d };
  if (faultCount) result.badge = { id: `${id}-badge`, count: faultCount };
  return JSON.stringify(result);
}

// Zahl mit Dezimalkomma
function number(value, digits) {
  return value.toFixed(digits).replace('.', ',');
}

function power(watts) {
  return Math.abs(watts) >= 1000 ? `${number(watts / 1000, 2)} kW` : `${Math.round(watts)} W`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Betriebszustand (Anhang 4.1), Störungen (Anhang 4.3), Gerätetypen (Anhang 4.6)

function stateText(state) {
  return RUNNING_STATES[state] ?? `Unbekannt (0x${state.toString(16).toUpperCase().padStart(4, '0')})`;
}

function isRunning(state) {
  return [0x0000, 0x0040, 0x0041, 0x0800, 0x1000, 0x4000, 0x4001, 0x8100, 0x8200, 0x9100].includes(state);
}

function isFaultState(state) {
  return state === 0x5500 || state === 0x0100 || state === 0x1500 || state === 0x0004;
}

function activeFaults(c) {
  const result = [];
  for (const [address, bits] of FAULT_REGISTERS) {
    const value = c.u32(address);
    bits.forEach((name, bit) => {
      if (name && (value >>> bit) & 1) result.push(name);
    });
  }
  return result;
}

const RUNNING_STATES = {
  0x0000: 'Betrieb', 0x0040: 'Betrieb', 0x0041: 'Laden im Inselbetrieb', 0x0200: 'Update fehlgeschlagen',
  0x0400: 'Wartungsmodus', 0x0800: 'Zwangsbetrieb', 0x1000: 'Inselbetrieb', 0x1111: 'Nicht initialisiert',
  0x1200: 'Initialer Standby', 0x0010: 'Initialer Standby', 0x1300: 'Abgeschaltet', 0x0002: 'Abgeschaltet',
  0x1400: 'Standby', 0x0008: 'Standby', 0x1500: 'Not-Aus', 0x0004: 'Not-Aus', 0x1600: 'Anlauf', 0x0020: 'Anlauf',
  0x1700: 'Abschaltung AFCI-Selbsttest', 0x1800: 'Anlagenaufbau', 0x1900: 'Sicherer Modus', 0x2000: 'Offener Regelkreis',
  0x2501: 'Neustart', 0x4000: 'Externes EMS', 0x4001: 'Notladebetrieb', 0x5500: 'Störung', 0x0100: 'Störung',
  0x8000: 'Gestoppt', 0x0001: 'Gestoppt', 0x8100: 'Leistungsreduziert', 0x8200: 'Dispatch-Betrieb',
  0x9100: 'Betrieb mit Warnung',
};

// Störungsregister: Protokolladresse und Name je Bit (null: reserviert). Namen wie im Protokoll.
const FAULT_REGISTERS = [
  [13050, ['Fan Alarm', 'Lightning Protection Alarm on AC Side', 'Lightning Protection Alarm on DC Side', 'Bypass Switch Abnormal',
    'Communication Alarm', 'Parallel Communication Alarm', 'Device Abnormality', 'Junction Box Leakage Protector Alarm',
    'PV1 Abnormal Warn', 'PV2 Abnormal Warn', 'PV3 Abnormal Warn', 'PV4 Abnormal Warn', 'Fan 2 Rotate Low Speed Alarm',
    'Fan 2 Stall Alarm', 'Meter Ports Reversed or Wrongly Connected', 'Software Version Mismatch', 'SPD or Fuse Alarm',
    'FRAM Read Alarm', 'SPI Com Alarm', 'Ambient Temperature Sensor Open Circuit Alarm',
    'Ambient Temperature Sensor Short Circuit Alarm', 'Inversion T Sensor Open Circuit Alarm',
    'Inversion T Sensor Short Circuit Alarm', 'Boost T Sensor Open Circuit Alarm', 'Boost T Sensor Short Circuit Alarm',
    'Input Cfg Alarm or Clock Reset Abnormal Alarm', 'PV HV Flt', 'Ambient Low Temperature Sensor Open Circuit Alarm',
    'Fan 1 Low Rotation Speed Alarm', 'Fan 1 Stall Alarm', 'Meter Communication Alarm', 'BOOST Short Circuit Alarm']],
  [13052, ['Grid Overvoltage', 'Grid Transient V-over', 'Grid Undervoltage', 'Grid V-low', null, 'AC C-over',
    'Grid Overfrequency', 'Grid Underfrequency', 'Grid Power Outage', 'Device Abnormality', 'Excessive Leakage Current',
    'Grid Abnormal', '10 Minutes Grid Overvoltage', 'High Grid Voltage', 'Output Overload', 'Grid Voltage Imbalance',
    'Inversion C-over Hardware Flt', 'High Grid Frequency', 'Grid F-low', 'V-Grid Uniform Fault',
    'Grid Frequency Uniform Fault', 'Network Side Protection Self-test Failed', 'Grounding Cable Fault',
    'Inversion V DC Ject V-over Flt', 'AC Side Undervoltage', 'AC Side Overvoltage', 'AC Side Underfrequency',
    'AC Side Overfrequency', 'Vac Unbal', 'Bypass Instantaneous Overcurrent', 'Bypass Switch Over Current', null]],
  [13054, ['Inversion Switch Tube Over-temperature', 'BOOST Switch Tube T-over', 'PV IR Flt', 'Bypass Switch Fault',
    'EPS Relay Failure', 'Junction Box Relay Fault', 'Input and Output Mismatch Fault', 'PV HV P-over Alarm or Prot',
    'Redundancy Fault', 'R-phase Inverter Voltage Sampling Abnormal', 'S-phase Inverter Voltage Sampling Abnormal',
    'T-phase Inverter Voltage Sampling Abnormal', 'R-phase DC Component Sampling Abnormal',
    'S-phase DC Component Sampling Abnormal', 'T-phase DC Component Sampling Abnormal', 'PV1 Current Sampling Abnormal',
    'PV2 Current Sampling Abnormal', 'PV1 MPPT Current Sampling Abnormal', 'PV2 MPPT Current Sampling Abnormal',
    'Control Board Power Supply Undervoltage Fault', 'Leak Current CT Self-detection Fault', 'SPI Com Flt',
    'LCD and Main DSP Communication Fault', null, 'PV3 Current Sampling Failure', 'N-wire Current Sampling Abnormal',
    'Balance Bridge Current Sampling Abnormal']],
  [13056, ['Module Overtemperature', 'Excessively High Ambient Temperature', 'Device Abnormality',
    'Low System Insulation Resistance', 'Device Abnormality', 'Device Abnormality', 'Device Abnormality',
    'Low Ambient Temperature', 'Device Abnormality', 'Device Abnormality', 'Device Abnormality',
    'Input Configuration Abnormality', 'Device Abnormality', 'Device Abnormality', 'Device Abnormality',
    'Backup Load Overpower Fault']],
  [13058, ['Device Abnormality', 'Device Abnormality', 'Device Abnormality', 'Device Abnormality', 'PV Access Failure',
    'Device Abnormality', 'Device Abnormality', null, null, 'PV1 Reverse Connection Fault', 'PV2 Reverse Connection Fault',
    'Device Abnormality', 'Device Abnormality', 'Device Abnormality', 'Device Abnormality', 'Device Abnormality',
    'Bus Overvoltage Hardware Fault', 'Busbar Average Undervoltage', 'PV Hardware Overcurrent Fault',
    'PV Voltage Exceeds Bus Voltage', 'BOOST1 Short Circuit Fault', 'BOOST2 Short Circuit Fault', 'DC C-over',
    'PV3 Overcurrent', 'PV3 Reverse Connection Fault', 'BOOST3 Short Circuit Fault', 'Half-bus Overvoltage Hardware Fault',
    'Balance Bridge Overcurrent Hardware Fault', 'PV4 Reverse Connection Fault']],
  [13060, ['PV Overcurrent Permanent Fault', 'Inversion Overcurrent Permanent Fault', 'High DC Injection Permanent Fault',
    'Bus V-over Perm. Flt', 'Relay Perm Fault', 'PV1 Self-check Permanent Fault', 'PV2 Self-check Permanent Fault',
    'Inversion Open-loop Self-detection Perm. Flt', 'Entire Temperature Sensor Failure',
    'BOOST3 Open-loop Self-check Permanent Fault', 'Balance Bridge Overcurrent Permanent Fault',
    'Half-bus Overvoltage Permanent Fault']],
  [13062, ['BDC Charge Transient I-over', 'BDC Discharge Transient I-over', 'Clamping Capacitance V-low Fault',
    'Clamping Capacitance Transient V-over', null, 'Battery Pre-charge Relay Failure', null, null, 'BDC Self-detect Flt',
    null, null, null, 'BDC T-over Flt', null, null, null, 'BDC Hardware I-over', null, null, null,
    'BDC Current Sampling Channel Abnormality', null, 'Leakage Current Sampling Channel Abnormality',
    'Secondary DSP Communication Fault', 'BDC Soft Start Flt']],
  [13064, ['BDC I-over Perm. Flt', null, 'Battery Overvoltage Permanent Fault', null, 'BDC Self-detect Permanent Flt',
    null, null, 'BDC Soft Start Perm. Flt']],
  [13066, [null, null, null, 'Battery Average Undervoltage Fault', null, null, null, 'Battery Overtemperature Fault',
    'Battery Low Temperature Fault', null, null, 'Battery Transient Overvoltage', 'Battery Average Overvoltage Fault', null,
    'BMS Communication Fault', 'Battery Hardware Overvoltage', 'Abnormal Battery Connection (Reversed Polarity)',
    'BMS and Battery Fault']],
  [13068, ['BDC T Sensor Open Circuit Alarm', 'BDC T Sensor Short Circuit Alarm']],
  [13070, ['BMS Overvoltage Alarm', 'BMS Overtemperature Alarm', 'BMS Low Temperature Alarm',
    'BMS Charge/Discharge Overcurrent Alarm', null, 'Battery Voltage Unbalance', null, 'BMS Undervoltage Alarm',
    'Abnormal SD Card', 'Cell Voltage Imbalance Alarm', 'Cell Temperature Difference Alarm',
    'Battery Module Inconsistency Alarm', 'Mixed Cell Alarm']],
  [13072, ['BMS Overvoltage Protection', 'BMS Overtemperature Protection', 'BMS Low Temperature Protection',
    'BMS Charge/Discharge Overcurrent Protection', 'Over Charge Power Limit Fault', 'Over Discharge Power Limit Fault',
    null, 'BMS Low Voltage Protection', 'Slave Battery Fault', 'Pre-Charge Failed', 'Abnormal External Power Line Status',
    'Current Sampling Fault', 'Temperature Sampling Fault', 'Voltage Sampling Fault',
    'Battery Internal Communication Failure', 'DC Contactor Failure']],
  [13074, ['FET Failure/Battery Switch Failure', 'Failure in Battery Internal Hardware', 'BMS Overcurrent Fault',
    'Battery Short Circuit Fault', 'BMS Internal Communication Fault', 'BMS Input Overvoltage', null,
    'BMS Software Version Mismatch Fault', 'Battery Heating Alarm', 'Battery Heating Circuit Abnormal', null, null,
    'Battery Self-test Fault']],
  [13078, ['BMS Internal Alarm']],
];

const DEVICE_TYPES = {
  0xd17: 'SH3.0RS', 0xd0d: 'SH3.6RS', 0xd18: 'SH4.0RS', 0xd0f: 'SH5.0RS', 0xd10: 'SH6.0RS', 0xd1a: 'SH8.0RS',
  0xd1b: 'SH10RS', 0xe00: 'SH5.0RT', 0xe01: 'SH6.0RT', 0xe02: 'SH8.0RT', 0xe03: 'SH10RT', 0xe10: 'SH5.0RT-20',
  0xe11: 'SH6.0RT-20', 0xe12: 'SH8.0RT-20', 0xe13: 'SH10RT-20', 0xe0c: 'SH5.0RT-V112', 0xe0d: 'SH6.0RT-V112',
  0xe0e: 'SH8.0RT-V112', 0xe0f: 'SH10RT-V112', 0xe08: 'SH5.0RT-V122', 0xe09: 'SH6.0RT-V122', 0xe0a: 'SH8.0RT-V122',
  0xe0b: 'SH10RT-V122', 0xe20: 'SH5T-V11', 0xe21: 'SH6T-V11', 0xe22: 'SH8T-V11', 0xe23: 'SH10T-V11', 0xe24: 'SH12T-V11',
  0xe25: 'SH15T-V11', 0xe26: 'SH20T-V11', 0xe28: 'SH25T-V11',
};

// ---------------------------------------------------------------------------------------------------------------------
// Modbus TCP

async function connect() {
  try {
    return await net.connect({ host, port, timeout: 3 });
  } catch (error) {
    throw error.code === 'ETIMEDOUT' ? 13 : 12;
  }
}

// Anfrage: Funktionscode, Registeradresse (Protokolladresse - 1), Anzahl
function pdu(code, address, quantity) {
  const bytes = new Uint8Array(5);
  const view = new DataView(bytes.buffer);
  bytes[0] = code;
  view.setUint16(1, address);
  view.setUint16(3, quantity);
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
// Ablauf (am Ende, damit die Tabellen oben schon definiert sind)
if (!node.timers.includes('poll')) node.every(Math.max(interval, 5000), 'poll');
if (node.trigger === 'request') return;
if (node.trigger === 'input' && !(node.changed.includes('read') && read)) return;

const last = (node.state.last ??= {});
try {
  node.state.data = await poll();
  node.state.errorCode = 0;
} catch (error) {
  if (typeof error !== 'number') throw error;
  node.state.errorCode = error;
}
return changedOnly({ ...outputs(node.state.data), status: statusJson(node.state.data, node.state.errorCode), errorCode: node.state.errorCode });
