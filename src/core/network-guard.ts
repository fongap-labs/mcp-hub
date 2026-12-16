/**
 * SSRF guard for outbound requests. It validates the literal target before a
 * fetcher connects; fetchers must additionally pin the resolved address (or
 * revalidate after DNS) so a name cannot rebind to a private address.
 */

export interface NetworkTargetPolicy {
  /** When set, only these hostnames (case-insensitive) are reachable. */
  allowedHosts?: readonly string[];
  /** Permit plain HTTP; only intended together with an allowed host. */
  allowHttp?: boolean;
}

export class UnsafeNetworkTargetError extends Error {
  constructor(reason: string) {
    super('unsafe_network_target: ' + reason);
    this.name = 'UnsafeNetworkTargetError';
  }
}

const FORBIDDEN_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.onion'];
const METADATA_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', 'metadata', 'fd00:ec2::254']);

function ipv4Private(host: string): boolean {
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts as [number, number, number, number];
  return a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224;
}

function ipv6Private(host: string): boolean {
  const value = host.toLowerCase();
  if (value === '::' || value === '::1') return true;
  if (value.startsWith('::ffff:')) {
    const rest = value.slice(7);
    if (rest.includes('.')) return ipv4Private(rest);
    const groups = rest.split(':');
    if (groups.length === 2) {
      const high = parseInt(groups[0]!, 16), low = parseInt(groups[1]!, 16);
      if (Number.isInteger(high) && Number.isInteger(low)) {
        return ipv4Private([high >> 8, high & 255, low >> 8, low & 255].join('.'));
      }
    }
    return true; // Unknown mapped form: fail closed.
  }
  const first = parseInt(value.split(':')[0] || '0', 16);
  if (!Number.isInteger(first)) return false;
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

export function assertSafeTarget(input: string | URL, policy: NetworkTargetPolicy = {}): URL {
  let url: URL;
  try { url = input instanceof URL ? new URL(input.href) : new URL(input); }
  catch { throw new UnsafeNetworkTargetError('invalid_url'); }
  const allowedHosts = policy.allowedHosts?.map(host => host.toLowerCase());
  if (allowedHosts !== undefined &&
      (allowedHosts.length === 0 || !allowedHosts.includes(url.hostname.toLowerCase()))) {
    throw new UnsafeNetworkTargetError('host_not_allowed');
  }
  const plainHttp = url.protocol === 'http:';
  if (url.protocol !== 'https:' && !(plainHttp && policy.allowHttp === true)) {
    throw new UnsafeNetworkTargetError('insecure_scheme');
  }
  if (url.username || url.password) throw new UnsafeNetworkTargetError('credentials_in_url');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) throw new UnsafeNetworkTargetError('missing_host');
  if (METADATA_HOSTS.has(host)) throw new UnsafeNetworkTargetError('metadata_endpoint');
  if (host === 'localhost' || FORBIDDEN_SUFFIXES.some(suffix => host.endsWith(suffix))) {
    throw new UnsafeNetworkTargetError('local_host');
  }
  if (ipv4Private(host) || ipv6Private(host)) throw new UnsafeNetworkTargetError('private_address');
  return url;
}
