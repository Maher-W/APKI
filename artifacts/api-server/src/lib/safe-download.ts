import dns, { type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 20_000;

function ipv4Number(address: string) {
  return address.split(".").reduce((total, part) => total * 256 + Number(part), 0);
}

function inRange(address: string, base: string, bits: number) {
  const mask = bits === 0 ? 0 : 2 ** 32 - 2 ** (32 - bits);
  return (ipv4Number(address) & mask) >>> 0 === (ipv4Number(base) & mask) >>> 0;
}

/** True only for addresses on the public internet (not loopback, private, link-local, or reserved). */
export function isPublicAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    return ![
      ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
      ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
      ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
    ].some(([base, bits]) => inRange(address, base as string, bits as number));
  }
  if (net.isIPv6(address)) {
    const groups = expandIPv6(address);
    if (!groups) return false;
    const [first, second] = groups;
    // IPv4-mapped (::ffff:a.b.c.d, also written ::ffff:7f00:1) and IPv4-compatible (::a.b.c.d)
    // addresses carry an IPv4 address in the last 32 bits.
    if (groups.slice(0, 5).every((group) => group === 0) && (groups[5] === 0xffff || groups[5] === 0)) {
      const v4 = `${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`;
      return groups[5] === 0xffff || groups[6] !== 0 ? isPublicAddress(v4) : false;
    }
    return !(
      (first & 0xfe00) === 0xfc00 || // unique local fc00::/7
      (first & 0xffc0) === 0xfe80 || // link-local fe80::/10
      (first & 0xff00) === 0xff00 || // multicast
      (first === 0x2001 && second === 0x0db8) || // documentation
      (first === 0x0064 && second === 0xff9b) // NAT64, can reach IPv4 private ranges
    );
  }
  return false;
}

/** Expands an IPv6 address (including a trailing dotted IPv4 part) into eight 16-bit groups. */
function expandIPv6(address: string): number[] | null {
  let text = address.toLowerCase().split("%")[0];
  const dotted = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const parts = dotted[1].split(".").map(Number);
    text = `${text.slice(0, -dotted[1].length)}${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  const [head, tail] = text.split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = tail !== undefined && tail ? tail.split(":") : [];
  const missing = 8 - headGroups.length - tailGroups.length;
  if (text.includes("::") ? missing < 1 : missing !== 0) return null;
  const groups = [...headGroups, ...Array(text.includes("::") ? missing : 0).fill("0"), ...tailGroups].map((group) =>
    parseInt(group, 16),
  );
  return groups.length === 8 && groups.every((group) => group >= 0 && group <= 0xffff) ? groups : null;
}

// Resolves the host and refuses non-public addresses at connection time, so a
// redirect or DNS trick cannot reach the server's own network.
const publicOnlyLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true }, (error, addresses: LookupAddress[]) => {
    if (error) return callback(error, "", 4);
    const allowed = addresses.filter((entry) => isPublicAddress(entry.address));
    if (allowed.length === 0 || allowed.length !== addresses.length) {
      return callback(new Error("this address is not on the public internet"), "", 4);
    }
    if ((options as dns.LookupOptions).all) {
      return (callback as unknown as (err: null, addresses: LookupAddress[]) => void)(null, allowed);
    }
    callback(null, allowed[0].address, allowed[0].family);
  });
};

export type ImageKind = "png" | "jpeg" | "gif";

export function detectImage(data: Buffer): ImageKind | "webp" | "svg" | null {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "jpeg";
  if (data.subarray(0, 4).toString("latin1") === "GIF8") return "gif";
  if (data.subarray(0, 4).toString("latin1") === "RIFF" && data.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  if (/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(data.subarray(0, 512).toString("utf8"))) return "svg";
  return null;
}

function requestOnce(url: URL, maxBytes: number): Promise<{ status: number; location?: string; body?: Buffer }> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const request = client.get(
      url,
      {
        lookup: publicOnlyLookup,
        timeout: TIMEOUT_MS,
        headers: { "User-Agent": "GeminiApkBuilder/1.1 (app icon download)", Accept: "image/png,image/jpeg,image/gif,image/*;q=0.8" },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume();
          resolve({ status, location: response.headers.location });
          return;
        }
        if (status !== 200) {
          response.resume();
          resolve({ status });
          return;
        }
        const declared = Number(response.headers["content-length"] ?? 0);
        if (declared > maxBytes) {
          response.destroy();
          reject(new Error(`the image is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            response.destroy();
            reject(new Error(`the image is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => resolve({ status, body: Buffer.concat(chunks) }));
        response.on("error", reject);
      },
    );
    request.on("timeout", () => request.destroy(new Error("the download timed out")));
    request.on("error", reject);
  });
}

/** Downloads an image from a public http(s) URL, following up to three redirects. */
export async function downloadPublicImage(rawUrl: string, maxBytes = 5 * 1024 * 1024) {
  let url = new URL(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("only http and https links are allowed");
    if (url.username || url.password) throw new Error("links with a user name or password are not allowed");
    // Node connects to IP-address hosts directly without calling the lookup
    // function, so check them here. The URL parser already normalizes forms such
    // as 2130706433 or 0x7f.1 to dotted 127.0.0.1.
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(host) && !isPublicAddress(host)) throw new Error("this address is not on the public internet");
    const result = await requestOnce(url, maxBytes);
    if (result.location) {
      url = new URL(result.location, url);
      continue;
    }
    if (result.status !== 200 || !result.body) throw new Error(`the server answered HTTP ${result.status}`);
    const kind = detectImage(result.body);
    if (kind === "webp" || kind === "svg") {
      throw new Error(`${kind.toUpperCase()} images are not supported; use a PNG or JPEG link`);
    }
    if (!kind) throw new Error("the link is not a PNG, JPEG, or GIF image (it may be a web page)");
    return { data: result.body, kind };
  }
  throw new Error("too many redirects");
}
