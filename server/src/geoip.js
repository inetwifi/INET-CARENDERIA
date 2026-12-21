import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import maxmind from "maxmind";

let readerPromise;
async function getReader() {
  const path = process.env.GEOIP_DATABASE_PATH;
  if (!path) return null;
  if (!readerPromise) {
    readerPromise = maxmind.open(path).catch((error) => {
      console.warn("GeoIP database unavailable:", error?.message || "unknown");
      readerPromise = null;
      return null;
    });
  }
  return readerPromise;
}

export async function lookupIpLocation(rawIp) {
  try {
    const ip = String(rawIp || "").replace(/^::ffff:/i, "");
    if (!isIP(ip) || ipaddr.parse(ip).range() !== "unicast") return null;
    const reader = await getReader();
    if (!reader) return null;
    const record = reader.get(ip);
    if (record?.location?.latitude == null || record?.location?.longitude == null) return null;
    return {
      city: record.city?.names?.en || null,
      region: record.subdivisions?.[0]?.names?.en || null,
      country: record.country?.names?.en || record.registered_country?.names?.en || null,
      latitude: record.location.latitude,
      longitude: record.location.longitude,
      accuracyRadiusKm: Number.isFinite(record.location.accuracy_radius) ? record.location.accuracy_radius : null,
      provider: "MaxMind GeoLite2"
    };
  } catch (error) {
    console.warn("GeoIP lookup failed:", error?.message || "unknown");
    return null;
  }
}
