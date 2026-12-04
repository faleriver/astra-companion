export const webSearchQueryLimit = 280;
export type WebSearchProvider = 'SearXNG' | 'DuckDuckGo';
export type WebSearchSource = { title: string; url: string; snippet: string; excerpt?: string };
export type WebSearchData = { provider: WebSearchProvider; query: string; results: WebSearchSource[]; fetched_at: string; untrusted: true };

export function webSearchQuery(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2 * webSearchQueryLimit
    || [...value].length > webSearchQueryLimit || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) return null;
  return value.trim() || null;
}

const blockedV4: [number[], number][] = [
  [[0], 8], [[10], 8], [[100, 64], 10], [[127], 8], [[169, 254], 16],
  [[172, 16], 12], [[192, 0, 0], 24], [[192, 0, 2], 24], [[192, 88, 99], 24],
  [[192, 168], 16], [[198, 18], 15], [[198, 51, 100], 24], [[203, 0, 113], 24], [[224], 3],
];

export function publicIpAddress(address: string, family: number): boolean {
  if (family === 4) {
    const octets = address.split('.').map(Number);
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(address) || octets.some(n => n > 255)) return false;
    const ip = octets.reduce((total, octet) => total * 256 + octet, 0);
    return !blockedV4.some(([prefix, bits]) => {
      const network = prefix.reduce((total, octet) => total * 256 + octet, 0) * 256 ** (4 - prefix.length);
      return (ip >>> (32 - bits)) === (network >>> (32 - bits));
    });
  }
  if (family !== 6 || !/^[0-9a-f:]+$/i.test(address)) return false;
  const [first, second = '0'] = address.split(':', 2);
  const lead = Number.parseInt(first, 16);
  const next = Number.parseInt(second || '0', 16);
  return lead >= 0x2000 && lead <= 0x3fff && lead !== 0x2002
    && !(lead === 0x2001 && (next < 0x0200 || next === 0x0db8))
    && !(lead === 0x3fff && next < 0x1000);
}

const localSuffixes = new Set(['localhost', 'local', 'internal', 'lan', 'home', 'intranet', 'arpa', 'test', 'invalid', 'example', 'onion']);

export function publicWebUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\\\x00-\x1f\x7f]/.test(value)) return null;
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || authority.includes('@')) return null;
  try {
    if (/[<>\p{Cc}\p{Cf}]/u.test(decodeURI(value))) return null;
    const url = new URL(value);
    if (url.href.length > 2048 || url.port || url.username || url.password) return null;
    if (url.hostname.startsWith('[')) return publicIpAddress(url.hostname.slice(1, -1), 6) ? url : null;
    if (/^[0-9.]+$/.test(url.hostname)) return publicIpAddress(url.hostname, 4) ? url : null;
    const host = url.hostname.replace(/\.$/, '');
    const labels = host.split('.');
    const tld = labels[labels.length - 1];
    if (host.length > 253 || labels.length < 2 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
      || !/^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(tld) || localSuffixes.has(tld)) return null;
    url.hostname = host;
    return url;
  } catch {
    return null;
  }
}

export function parseWebSearchData(value: unknown): WebSearchData | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const query = webSearchQuery(raw.query);
  const provider = raw.provider === 'SearXNG' || raw.provider === 'DuckDuckGo' ? raw.provider : null;
  if (!provider || raw.untrusted !== true || !query || !Array.isArray(raw.results)
    || raw.results.length > 5 || typeof raw.fetched_at !== 'string' || raw.fetched_at.length > 40
    || !Number.isFinite(Date.parse(raw.fetched_at))) return null;
  const results: WebSearchSource[] = [];
  for (const item of raw.results) {
    const url = publicWebUrl(item?.url);
    if (!url || typeof item.title !== 'string' || !item.title.trim() || item.title.length > 512
      || typeof item.snippet !== 'string' || item.snippet.length > 1024) return null;
    if (item.excerpt !== undefined && (typeof item.excerpt !== 'string' || item.excerpt.length > 2048)) return null;
    results.push({
      title: item.title,
      url: url.href,
      snippet: item.snippet,
      ...(typeof item.excerpt === 'string' && item.excerpt.trim() ? { excerpt: item.excerpt } : {}),
    });
  }
  return { provider, query, results, fetched_at: raw.fetched_at, untrusted: true };
}

export function parseWebSearchReceipt(content: string): WebSearchData | null {
  if (typeof content !== 'string' || content.length > 65536) return null;
  try {
    const envelope = JSON.parse(content);
    return envelope?.ok === true ? parseWebSearchData(envelope.data) : null;
  } catch {
    return null;
  }
}
