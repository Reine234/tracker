const fs = require("fs");

const GPS_FILE = "gps_data.json";
const FENCES_FILE = "fences.json";
const REPORT_FILE = "geofence_report.json";

function distanceInMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;

  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isInsideFence(point, fence) {
  const distance = distanceInMeters(
    fence.centerLatitude,
    fence.centerLongitude,
    point.latitude,
    point.longitude
  );

  return {
    inside: distance <= fence.radiusMeters,
    distanceFromCenterMeters: Math.round(distance)
  };
}

const gpsData = JSON.parse(fs.readFileSync(GPS_FILE, "utf8"));
const fences = JSON.parse(fs.readFileSync(FENCES_FILE, "utf8"));

const report = {
  reportName: "Geofence Violation Report",
  generatedAt: new Date().toISOString(),
  totalGpsPointsChecked: gpsData.length,
  fencesChecked: fences.map(f => ({
    id: f.id,
    name: f.name,
    centerLatitude: f.centerLatitude,
    centerLongitude: f.centerLongitude,
    radiusMeters: f.radiusMeters
  })),
  violations: []
};

for (const fence of fences) {
  let previousState = null;

  for (const point of gpsData) {
    if (!point.latitude || !point.longitude) continue;

    const currentState = isInsideFence(point, fence);

    if (
      previousState &&
      previousState.inside !== currentState.inside
    ) {
      report.violations.push({
        fenceId: fence.id,
        fenceName: fence.name,
        event: currentState.inside ? "IN_FENCE" : "OUT_FENCE",
        deviceId: point.deviceId,
        date: point.date,
        time: point.time,
        latitude: point.latitude,
        longitude: point.longitude,
        speed: point.speed,
        distanceFromFenceCenterMeters: currentState.distanceFromCenterMeters,
        description: currentState.inside
          ? `Tracker entered ${fence.name}`
          : `Tracker exited ${fence.name}`
      });
    }

    previousState = currentState;
  }
}

fs.writeFileSync(REPORT_FILE, JSON.stringify(report, null, 2));

console.log(`Created ${REPORT_FILE}`);
console.log(`Violations found: ${report.violations.length}`);