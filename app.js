const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = 3010;
const PUBLIC_URL = `http://209.74.89.129:${PORT}`;

const DEFAULT_TRACKER_ID = "7026279086";
const API_KEY = "CHD_9x7KqP2Lm4VzR8Nf6TwY1Ua";

const GPS_FILES_BY_TRACKER = {
  "7026279086": "/root/gps-tracker-7026279086/gps_data.json",
  "7026300658": "/root/gps-tracker-7026300658-clean/gps_data.json"
};

const FENCES_FILE = path.join(__dirname, "fences.json");
const ALERTS_FILE = path.join(__dirname, "alerts.json");

app.use(express.json({ limit: "2mb" }));

app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

app.use(express.static(path.join(__dirname, "public")));

const trackerCache = new Map();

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
  } catch (error) {
    console.error(`Could not read JSON file ${file}:`, error.message);
    return fallback;
  }
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function resolveTrackerId(requestedDeviceId) {
  const deviceId = String(
    requestedDeviceId || DEFAULT_TRACKER_ID
  ).trim();

  if (!GPS_FILES_BY_TRACKER[deviceId]) {
    return null;
  }

  return deviceId;
}

function getGpsFileForTracker(deviceId) {
  return GPS_FILES_BY_TRACKER[deviceId] || null;
}

function convertCoordinate(value, direction) {
  if (!value || !direction) return null;

  const numeric = Number(value);

  if (Number.isNaN(numeric)) {
    return null;
  }

  const degrees = Math.floor(numeric / 100);
  const minutes = numeric - degrees * 100;

  let decimal = degrees + minutes / 60;

  if (direction === "S" || direction === "W") {
    decimal = -decimal;
  }

  return decimal;
}

function buildTrackerTimestamp(date, time) {
  if (!date || !time) {
    return null;
  }

  // Tracker time is interpreted as Cameroon local time, UTC+1.
  const iso = `${date}T${time}+01:00`;
  const parsed = new Date(iso);

  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed.toISOString();
}

function parseRawTrackerPacket(raw, receivedAt) {
  if (!raw || typeof raw !== "string") {
    return null;
  }

  if (!raw.startsWith("*HQ")) {
    return null;
  }

  try {
    const clean = raw
      .replace(/^\*/, "")
      .replace(/#$/, "");

    const parts = clean.split(",");

    if (parts.length < 13) {
      return null;
    }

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

    const eventAt = buildTrackerTimestamp(date, time);

    return {
      raw,
      manufacturer: parts[0],
      deviceId,
      messageType: parts[2],
      date,
      time,
      eventAt,
      gpsValid: gpsStatus === "A",
      latitude,
      longitude,
      speed: Number.isFinite(speed) ? speed : 0,
      direction: Number.isFinite(direction) ? direction : 0,
      vehicleStatus,
      batteryPercent: Number(parts[20] || 0),
      receivedAt: receivedAt || new Date().toISOString()
    };
  } catch (error) {
    console.error(
      "Could not parse tracker packet:",
      error.message
    );

    return null;
  }
}

function normalizePoint(point) {
  if (!point) {
    return null;
  }

  let normalized = null;

  if (
    point.latitude !== undefined &&
    point.longitude !== undefined &&
    !Number.isNaN(Number(point.latitude)) &&
    !Number.isNaN(Number(point.longitude))
  ) {
    normalized = {
      ...point,
      latitude: Number(point.latitude),
      longitude: Number(point.longitude),
      speed: Number(point.speed || 0),
      direction: Number(point.direction || 0)
    };
  } else if (point.raw) {
    normalized = parseRawTrackerPacket(
      point.raw,
      point.receivedAt
    );
  }

  if (!normalized) {
    return null;
  }

  const eventAt =
    normalized.eventAt ||
    buildTrackerTimestamp(
      normalized.date,
      normalized.time
    ) ||
    normalized.receivedAt ||
    null;

  return {
    ...normalized,
    eventAt
  };
}

function getPointTime(point) {
  const value =
    point.eventAt ||
    point.receivedAt ||
    0;

  const timestamp = new Date(value).getTime();

  if (Number.isNaN(timestamp)) {
    return 0;
  }

  return timestamp;
}

function getNormalizedTrackerData(deviceId) {
  const gpsFile = getGpsFileForTracker(deviceId);

  if (!gpsFile) {
    return [];
  }

  try {
    const stat = fs.statSync(gpsFile);
    const cached = trackerCache.get(deviceId);

    if (
      cached &&
      cached.mtimeMs === stat.mtimeMs &&
      cached.size === stat.size
    ) {
      return cached.data;
    }

    const rawData = readJson(gpsFile, []);
    const source = Array.isArray(rawData)
      ? rawData
      : [];

    const normalized = source
      .map(normalizePoint)
      .filter(
        point =>
          point &&
          String(point.deviceId) === String(deviceId)
      )
      .sort(
        (a, b) =>
          getPointTime(a) - getPointTime(b)
      );

    trackerCache.set(deviceId, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      data: normalized
    });

    return normalized;
  } catch (error) {
    console.error(
      `Could not load GPS data for ${deviceId}:`,
      error.message
    );

    return [];
  }
}

function isUsableCoordinate(point) {
  if (!point) {
    return false;
  }

  const latitude = Number(point.latitude);
  const longitude = Number(point.longitude);

  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude !== 0 &&
    longitude !== 0
  );
}

function getLatestUsablePoint(deviceId) {
  const data = getNormalizedTrackerData(deviceId);

  for (
    let index = data.length - 1;
    index >= 0;
    index -= 1
  ) {
    if (isUsableCoordinate(data[index])) {
      return data[index];
    }
  }

  return null;
}

function getLatestRawPoint(deviceId) {
  const data = getNormalizedTrackerData(deviceId);

  return data.length
    ? data[data.length - 1]
    : null;
}

function parseOptionalDate(value) {
  if (!value) {
    return null;
  }

  const parsed = new Date(value);

  return Number.isNaN(parsed.getTime())
    ? null
    : parsed;
}

function filterHistoryByQuery(history, query) {
  const from = parseOptionalDate(query.from);
  const to = parseOptionalDate(query.to);
  const gpsValidOnly = query.gpsValid === "true";

  let filtered = history.filter(point => {
    const pointTime = getPointTime(point);

    if (
      from &&
      pointTime < from.getTime()
    ) {
      return false;
    }

    if (
      to &&
      pointTime > to.getTime()
    ) {
      return false;
    }

    if (
      gpsValidOnly &&
      !point.gpsValid
    ) {
      return false;
    }

    return true;
  });

  const limit = Number(query.limit || 0);

  if (
    Number.isInteger(limit) &&
    limit > 0 &&
    filtered.length > limit
  ) {
    filtered = filtered.slice(-limit);
  }

  return filtered;
}

app.get("/gps-data", (req, res) => {
  const deviceId = resolveTrackerId(
    req.query.deviceId
  );

  if (!deviceId) {
    return res.status(400).json({
      success: false,
      error: "Unknown tracker ID"
    });
  }

  const history =
    getNormalizedTrackerData(deviceId);

  return res.json(
    filterHistoryByQuery(history, req.query)
  );
});

app.get("/latest-location", (req, res) => {
  const deviceId = resolveTrackerId(
    req.query.deviceId
  );

  if (!deviceId) {
    return res.status(400).json({
      success: false,
      error: "Unknown tracker ID"
    });
  }

  return res.json(
    getLatestUsablePoint(deviceId)
  );
});

app.get(
  "/tracker-connection-status",
  (req, res) => {
    const deviceId = resolveTrackerId(
      req.query.deviceId
    );

    if (!deviceId) {
      return res.status(400).json({
        success: false,
        error: "Unknown tracker ID"
      });
    }

    const latest =
      getLatestRawPoint(deviceId);

    if (!latest) {
      return res.json({
        connected: false,
        status: "NO DATA",
        trackerId: deviceId
      });
    }

    /*
      Use receivedAt for connection status because a tracker
      can upload an older buffered GPS location later.
    */
    const receivedTimestamp = new Date(
      latest.receivedAt || 0
    ).getTime();

    const ageSeconds = Number.isNaN(
      receivedTimestamp
    )
      ? 999999
      : (Date.now() - receivedTimestamp) / 1000;

    return res.json({
      connected: ageSeconds < 7200,
      status:
        ageSeconds < 7200
          ? "ONLINE / CONNECTED"
          : "LAST UPDATE OLD",
      trackerId: deviceId,
      gpsValid: latest.gpsValid,
      lastUpdate: latest.receivedAt,
      eventAt: latest.eventAt,
      ageSeconds: Math.max(
        0,
        Math.floor(ageSeconds)
      )
    });
  }
);

app.get(
  "/api/tracker/full",
  requireApiKey,
  (req, res) => {
    const deviceId = resolveTrackerId(
      req.query.deviceId
    );

    if (!deviceId) {
      return res.status(400).json({
        success: false,
        error: "Unknown tracker ID"
      });
    }

    const fullHistory =
      getNormalizedTrackerData(deviceId);

    const history =
      filterHistoryByQuery(
        fullHistory,
        req.query
      );

    const latestUsableLocation =
      getLatestUsablePoint(deviceId);

    const latestRawPacket =
      getLatestRawPoint(deviceId);

    const alerts = readJson(
      ALERTS_FILE,
      []
    )
      .filter(
        alert =>
          !alert.deviceId ||
          alert.deviceId === deviceId
      )
      .slice(-50)
      .reverse();

    const lastReceivedTimestamp =
      latestRawPacket &&
      latestRawPacket.receivedAt
        ? new Date(
            latestRawPacket.receivedAt
          ).getTime()
        : null;

    const ageSeconds =
      lastReceivedTimestamp !== null &&
      !Number.isNaN(lastReceivedTimestamp)
        ? Math.floor(
            (Date.now() -
              lastReceivedTimestamp) /
              1000
          )
        : null;

    return res.json({
      success: true,
      trackerId: deviceId,
      latestLocation:
        latestUsableLocation,
      latestPacket:
        latestRawPacket,
      status: {
        connected:
          ageSeconds !== null &&
          ageSeconds < 7200,
        gpsValid:
          latestRawPacket
            ? latestRawPacket.gpsValid
            : false,
        lastUpdate:
          latestRawPacket
            ? latestRawPacket.receivedAt
            : null,
        eventAt:
          latestRawPacket
            ? latestRawPacket.eventAt
            : null,
        ageSeconds
      },
      history,
      historyCount: history.length,
      alerts
    });
  }
);

app.get("/fences", (req, res) => {
  res.json(
    readJson(FENCES_FILE, [])
  );
});

app.post("/fences", (req, res) => {
  const fences = readJson(
    FENCES_FILE,
    []
  );

  const centerLatitude = Number(
    req.body.centerLatitude
  );

  const centerLongitude = Number(
    req.body.centerLongitude
  );

  const radiusMeters = Number(
    req.body.radiusMeters
  );

  const name = String(
    req.body.name || ""
  ).trim();

  if (
    !name ||
    !Number.isFinite(centerLatitude) ||
    !Number.isFinite(centerLongitude) ||
    !Number.isFinite(radiusMeters) ||
    radiusMeters <= 0
  ) {
    return res.status(400).json({
      success: false,
      error:
        "A valid name, centre and radius are required."
    });
  }

  const fence = {
    id: Date.now().toString(),
    name,
    centerLatitude,
    centerLongitude,
    radiusMeters,
    type: "round",
    createdAt:
      new Date().toISOString()
  };

  fences.push(fence);
  writeJson(FENCES_FILE, fences);

  return res.json({
    success: true,
    fence
  });
});

app.delete(
  "/fences/:id",
  (req, res) => {
    const fences = readJson(
      FENCES_FILE,
      []
    );

    const updated = fences.filter(
      fence =>
        fence.id !== req.params.id
    );

    writeJson(
      FENCES_FILE,
      updated
    );

    res.json({
      success: true
    });
  }
);

app.get("/alerts", (req, res) => {
  const requestedDeviceId =
    req.query.deviceId;

  const alerts = readJson(
    ALERTS_FILE,
    []
  );

  if (!requestedDeviceId) {
    return res.json(alerts);
  }

  return res.json(
    alerts.filter(
      alert =>
        !alert.deviceId ||
        alert.deviceId ===
          requestedDeviceId
    )
  );
});

app.post(
  "/alerts/mark-seen",
  (req, res) => {
    const requestedDeviceId =
      req.body.deviceId ||
      req.query.deviceId;

    const alerts = readJson(
      ALERTS_FILE,
      []
    );

    const updated = alerts.map(
      alert => {
        if (
          requestedDeviceId &&
          alert.deviceId &&
          alert.deviceId !==
            requestedDeviceId
        ) {
          return alert;
        }

        return {
          ...alert,
          seen: true
        };
      }
    );

    writeJson(
      ALERTS_FILE,
      updated
    );

    res.json({
      success: true
    });
  }
);

app.use(
  (error, req, res, next) => {
    console.error(
      "Unhandled server error:",
      error
    );

    if (res.headersSent) {
      return next(error);
    }

    return res.status(500).json({
      success: false,
      error: "Internal server error"
    });
  }
);

app.listen(
  PORT,
  "0.0.0.0",
  () => {
    console.log(
      `Google Maps dashboard running on ${PUBLIC_URL}`
    );
  }
);