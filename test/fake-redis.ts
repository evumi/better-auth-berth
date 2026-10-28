import type { RedisCommander } from '../src/storage.js';

/** Just the commands the storage sends, with Redis TTL semantics on a controllable clock. */
export class FakeRedis implements RedisCommander {
  now = 0;
  readonly data = new Map<string, { value: string; expiresAt?: number }>();
  readonly log: string[][] = [];

  private live(key: string) {
    const entry = this.data.get(key);
    if (entry?.expiresAt !== undefined && entry.expiresAt <= this.now) {
      this.data.delete(key);
      return undefined;
    }
    return entry;
  }

  ttl(key: string): number | undefined {
    const e = this.live(key);
    return e?.expiresAt === undefined ? undefined : (e.expiresAt - this.now) / 1000;
  }

  async send(command: string, args: string[]): Promise<unknown> {
    this.log.push([command, ...args]);
    const [key = '', ...rest] = args;
    switch (command) {
      case 'GET':
        return this.live(key)?.value ?? null;
      case 'GETDEL': {
        const v = this.live(key)?.value ?? null;
        this.data.delete(key);
        return v;
      }
      case 'DEL':
        return this.data.delete(key) ? 1 : 0;
      case 'SET': {
        const [value = '', ...opts] = rest;
        const nx = opts.includes('NX');
        if (nx && this.live(key)) return null;
        const ex = opts.indexOf('EX');
        this.data.set(key, ex >= 0 ? { value, expiresAt: this.now + Number(opts[ex + 1]) * 1000 } : { value });
        return 'OK';
      }
      case 'INCR': {
        const e = this.live(key);
        const n = Number(e?.value ?? '0') + 1;
        this.data.set(key, { ...e, value: String(n) });
        return n;
      }
      case 'EXPIRE': {
        const e = this.live(key);
        if (!e || (rest.includes('NX') && e.expiresAt !== undefined)) return 0;
        e.expiresAt = this.now + Number(rest[0]) * 1000;
        return 1;
      }
      default:
        throw new Error(`unexpected command ${command}`);
    }
  }
}
