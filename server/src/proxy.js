import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

let readerPromise;

async function getReader() {
  const path = process.env.IP2PROXY_DATABASE_PATH;
  if (!path) return null;
  if (!readerPromise) {
    readerPromise = import("ip2proxy-nodejs").then(async (mod) => {
      const IP2Proxy = mod.IP2Proxy || mod.default?.IP2Proxy;
      if (!IP2Proxy) throw new Error("IP2Proxy SDK export unavailable");
      const reader = new IP2Proxy();
      const opened = await reader.openAsync(path);
      if (opened !== 0 && opened !== undefined) throw new Error("IP2Proxy database could not be opened");
      return reader;
    }).catch((error) => {
      console.warn("IP2Proxy database unavailable:", error?.message || "unknown");
      readerPromise = null;
      return null;
    });
  }
  return readerPromise;
}

export async function lookupIpProxy(rawIp) {
  try {
    const ip = String(rawIp || "").replace(/^::ffff:/i, "");
    if (!isIP(ip) || ipaddr.parse(ip).range() !== "unicast") return null;
    const reader = await getReader();
    if (!reader) return { status: "database_unavailable", vpnStatus: "unknown" };
    const fields = await reader.getAllAsync(ip);
    if (!fields) return { status: "no_record", vpnStatus: "unknown" };
    const proxyType = fields.proxyType || null;
    const isProxy = Number(fields.isProxy);
    return {
      status: "checked",
      isProxy: Number.isFinite(isProxy) ? isProxy === 1 : null,
      isDataCenter: Number.isFinite(isProxy) ? isProxy === 2 : null,
      proxyType,
      isp: fields.isp || null,
      domain: fields.domain || null,
      asn: fields.asn || null,
      as: fields.as || null,
      provider: fields.provider || null,
      lastSeen: fields.lastSeen || null,
      threat: fields.threat || null,
      fraudScore: fields.fraudScore || null,
      databasePackage: reader.getPackageVersion?.() || null,
      databaseVersion: reader.getDatabaseVersion?.() || null,
      // IP2Proxy LITE does not include VPN classification/provider fields.
      vpnStatus: "not_covered_by_lite_database"
    };
  } catch (error) {
    console.warn("IP2Proxy lookup failed:", error?.message || "unknown");
    return { status: "lookup_error", vpnStatus: "unknown" };
  }
}
