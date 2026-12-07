import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export function isPublicIPv4(address: string) {
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113));
}

export async function publicIPv4(hostname: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const records = await Promise.race([
      lookup(hostname, { all: true, family: 4 }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('DNS lookup timed out')), 5000); timer.unref(); }),
    ]);
    if (!records.length || records.some(record => !isPublicIPv4(record.address))) throw new Error('Destination must resolve only to public IPv4 addresses');
    return records[0].address;
  } finally { clearTimeout(timer); }
}

export function webhookUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || !['', '443'].includes(url.port)) {
    throw new Error('Use a public HTTPS webhook on port 443, without embedded credentials or a fragment');
  }
  return url;
}

