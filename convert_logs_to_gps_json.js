const fs = require("fs");

const INPUT_FILE = "raw_tracker_logs.txt";
const OUTPUT_FILE = "gps_data.json";

function convertCoordinate(value, direction) {
  const raw = String(value);
  const dotIndex = raw.indexOf(".");
  const degreeLength = dotIndex > 4 ? 3 : 2;

  const degrees = Number(raw.slice(0, degreeLength));
  const minutes = Number(raw.slice(degreeLength));

  let decimal = degrees + minutes / 60;

  if (direction === "S" || direction === "W") {
    decimal *= -1;
  }

  return decimal;
}

function parseDate(value) {
  const day = value.slice(0, 2);
  const month = value.slice(2, 4);
  const year = `20${value.slice(4, 6)}`;
  return `${year}-${month}-${day}`;
}

function parseTime(value) {
  return `${value.slice(0, 2)}:${value.slice(2, 4)}:${value.slice(4, 6)}`;
}

function parsePacket(raw) {
  const clean = raw.trim().replace("*", "").replace("#", "");
  const parts = clean.split(",");

  return {
    raw: raw.trim(),
    manufacturer: parts[0],
    deviceId: parts[1],
    messageType: parts[2],
    date: parseDate(parts[11]),
    time: parseTime(parts[3]),
    gpsValid: parts[4] === "A",
    latitude: convertCoordinate(parts[5], parts[6]),
    longitude: convertCoordinate(parts[7], parts[8]),
    speed: Number(parts[9] || 0),
    direction: Number(parts[10] || 0),
    vehicleStatus: parts[12],
    receivedAt: new Date(`${parseDate(parts[11])}T${parseTime(parts[3])}+01:00`).toISOString()
  };
}

const text = fs.readFileSync(INPUT_FILE, "utf8");

const packets = text.match(/\*HQ,7026279086[^#]+#/g) || [];

const gpsData = packets.map(parsePacket);

fs.writeFileSync(OUTPUT_FILE, JSON.stringify(gpsData, null, 2));

console.log(`Converted ${gpsData.length} records into ${OUTPUT_FILE}`);