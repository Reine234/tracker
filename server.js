const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = 3010;
const PUBLIC_URL = `http://209.74.89.129:${PORT}`;

const DEFAULT_TRACKER_ID = "7026279086";
const API_KEY = "chindha_tracker_2026_secure_key";

const GPS_FILES_BY_TRACKER = {
  "7026279086": "/root/gps-tracker-7026279086/gps_data.json",
  "7026300658": "/root/gps-tracker-7026300658-clean/gps_data.json"
};

const GPS_FILE = GPS_FILES_BY_TRACKER[DEFAULT_TRACKER_ID];

const FENCES_FILE = path.join(__dirname, "fences.json");
const ALERTS_FILE = path.join(__dirname, "alerts.json");

app.use(express.json());

app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

app.use(express.static(path.join(__dirname, "public")));

function requireApiKey(req, res, next) {
  const apiKey = req.headers["x-api-key"] || req.query.apiKey;

  if (apiKey !== API_KEY) {
    return res.status(401).json({
      success: false,
      error: "Unauthorized"
    });
  }

  next();
}

function readJson(file, fallback = []) {
  try {
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, JSON.stringify(fallback, null, 2));
    }

    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function getGpsFileForTracker(deviceId) {
  return GPS_FILES_BY_TRACKER[deviceId] || GPS_FILES_BY_TRACKER[DEFAULT_TRACKER_ID];
}

function convertCoordinate(value, direction) {
  if (!value || !direction) return null;

  const numeric = Number(value);
  if (Number.isNaN(numeric)) return null;

  const degrees = Math.floor(numeric / 100);
  const minutes = numeric - degrees * 100;

  let decimal = degrees + minutes / 60;

  if (direction === "S" || direction === "W") {
    decimal = -decimal;
  }

  return decimal;
}

function parseRawTrackerPacket(raw, receivedAt) {
  if (!raw || typeof raw !== "string") return null;
  if (!raw.startsWith("*HQ")) return null;

  try {
    const clean = raw.replace("*", "").replace("#", "");
    const parts = clean.split(",");

    if (parts.length < 13) return null;

    const deviceId = parts[1];
    const rawTime = parts[3];
    const gpsStatus = parts[4];

    const latitude = convertCoordinate(parts[5], parts[6]);
    const longitude = convertCoordinate(parts[7], parts[8]);

    const speed = Number(parts[9] || 0);
    const direction = Number(parts[10] || 0);
    const rawDate = parts[11];
    const vehicleStatus = parts[12];

    let date = "";
    let time = "";

    if (rawDate && rawDate.length === 6) {
      const day = rawDate.substring(0, 2);
      const month = rawDate.substring(2, 4);
      const year = `20${rawDate.substring(4, 6)}`;
      date = `${year}-${month}-${day}`;
    }

    if (rawTime && rawTime.length >= 6) {
      const hour = rawTime.substring(0, 2);
      const minute = rawTime.substring(2, 4);
      const second = rawTime.substring(4, 6);
      time = `${hour}:${minute}:${second}`;
    }

    return {
      raw,
      manufacturer: parts[0],
      deviceId,
      messageType: parts[2],
      date,
      time,
      gpsValid: gpsStatus === "A",
      latitude,
      longitude,
      speed,
      direction,
      vehicleStatus,
      batteryPercent: Number(parts[20] || 0),
      receivedAt: receivedAt || new Date().toISOString()
    };
  } catch {
    return null;
  }
}

function normalizePoint(point) {
  if (!point) return null;

  if (
    point.latitude !== undefined &&
    point.longitude !== undefined &&
    !isNaN(Number(point.latitude)) &&
    !isNaN(Number(point.longitude))
  ) {
    return {
      ...point,
      latitude: Number(point.latitude),
      longitude: Number(point.longitude)
    };
  }

  if (point.raw) {
    return parseRawTrackerPacket(point.raw, point.receivedAt);
  }

  return null;
}

function getTrackerData(deviceId) {
  const gpsFile = getGpsFileForTracker(deviceId);
  return readJson(gpsFile, []);
}

function getNormalizedTrackerData(deviceId) {
  return getTrackerData(deviceId)
    .map(normalizePoint)
    .filter(p => p && p.deviceId === deviceId);
}

function getLatestUsablePoint(deviceId) {
  return getNormalizedTrackerData(deviceId)
    .filter(p =>
      p.latitude !== undefined &&
      p.longitude !== undefined &&
      Number(p.latitude) !== 0 &&
      Number(p.longitude) !== 0 &&
      !isNaN(Number(p.latitude)) &&
      !isNaN(Number(p.longitude))
    )
    .sort((a, b) => new Date(b.receivedAt || 0) - new Date(a.receivedAt || 0))[0] || null;
}

function getLatestRawPoint(deviceId) {
  return getNormalizedTrackerData(deviceId)
    .sort((a, b) => new Date(b.receivedAt || 0) - new Date(a.receivedAt || 0))[0] || null;
}

app.get("/gps-data", (req, res) => {
  const requestedDeviceId = req.query.deviceId || DEFAULT_TRACKER_ID;
  res.json(getNormalizedTrackerData(requestedDeviceId));
});

app.get("/latest-location", (req, res) => {
  const requestedDeviceId = req.query.deviceId || DEFAULT_TRACKER_ID;
  res.json(getLatestUsablePoint(requestedDeviceId));
});

app.get("/tracker-connection-status", (req, res) => {
  const requestedDeviceId = req.query.deviceId || DEFAULT_TRACKER_ID;
  const latest = getLatestRawPoint(requestedDeviceId);

  if (!latest) {
    return res.json({
      connected: false,
      status: "NO DATA",
      trackerId: requestedDeviceId
    });
  }

  const ageSeconds =
    (Date.now() - new Date(latest.receivedAt || 0).getTime()) / 1000;

  res.json({
    connected: ageSeconds < 7200,
    status: ageSeconds < 7200 ? "ONLINE / CONNECTED" : "LAST UPDATE OLD",
    trackerId: requestedDeviceId,
    gpsValid: latest.gpsValid,
    lastUpdate: latest.receivedAt,
    ageSeconds: Math.floor(ageSeconds)
  });
});

app.get("/api/tracker/full", requireApiKey, (req, res) => {
  const requestedDeviceId = req.query.deviceId || DEFAULT_TRACKER_ID;

  const history = getNormalizedTrackerData(requestedDeviceId);
  const latestUsableLocation = getLatestUsablePoint(requestedDeviceId);
  const latestRawPacket = getLatestRawPoint(requestedDeviceId);

  const alerts = readJson(ALERTS_FILE, [])
    .filter(alert => !alert.deviceId || alert.deviceId === requestedDeviceId)
    .slice(-50)
    .reverse();

  const ageSeconds = latestRawPacket && latestRawPacket.receivedAt
    ? Math.floor((Date.now() - new Date(latestRawPacket.receivedAt).getTime()) / 1000)
    : null;

  res.json({
    success: true,
    trackerId: requestedDeviceId,
    latestLocation: latestUsableLocation,
    latestPacket: latestRawPacket,
    status: {
      connected: ageSeconds !== null && ageSeconds < 7200,
      gpsValid: latestRawPacket ? latestRawPacket.gpsValid : false,
      lastUpdate: latestRawPacket ? latestRawPacket.receivedAt : null,
      ageSeconds
    },
    history: history.slice(-500),
    alerts
  });
});

app.get("/fences", (req, res) => {
  res.json(readJson(FENCES_FILE, []));
});

app.post("/fences", (req, res) => {
  const fences = readJson(FENCES_FILE, []);

  const fence = {
    id: Date.now().toString(),
    name: req.body.name,
    centerLatitude: Number(req.body.centerLatitude),
    centerLongitude: Number(req.body.centerLongitude),
    radiusMeters: Number(req.body.radiusMeters),
    type: "round",
    createdAt: new Date().toISOString()
  };

  fences.push(fence);
  writeJson(FENCES_FILE, fences);

  res.json({ success: true, fence });
});

app.delete("/fences/:id", (req, res) => {
  const fences = readJson(FENCES_FILE, []);
  const updated = fences.filter(f => f.id !== req.params.id);

  writeJson(FENCES_FILE, updated);
  res.json({ success: true });
});

app.get("/alerts", (req, res) => {
  const requestedDeviceId = req.query.deviceId;

  const alerts = readJson(ALERTS_FILE, []);

  if (!requestedDeviceId) {
    return res.json(alerts);
  }

  res.json(
    alerts.filter(alert =>
      !alert.deviceId || alert.deviceId === requestedDeviceId
    )
  );
});

app.post("/alerts/mark-seen", (req, res) => {
  const alerts = readJson(ALERTS_FILE, []);

  const updated = alerts.map(alert => ({
    ...alert,
    seen: true
  }));

  writeJson(ALERTS_FILE, updated);
  res.json({ success: true });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Google Maps dashboard running on ${PUBLIC_URL}`);
});