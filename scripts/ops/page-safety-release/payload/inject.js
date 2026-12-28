import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
export function parseInjectConfig(value) {
    const bad = (why) => new Error('Invalid inject configuration: ' + why);
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw bad('must be an object');
    const input = value;
    for (const key of Object.keys(input))
        if (!['url', 'surface', 'tokenFile'].includes(key))
            throw bad('unknown field ' + key);
    let url;
    try {
        url = new URL(String(input.url));
    }
    catch {
        throw bad('url is not a URL');
    }
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
        throw bad('url must be a plain loopback http origin');
    if (typeof input.surface !== 'string' || !/^[a-z0-9-]{1,64}$/.test(input.surface))
        throw bad('surface is not a surface id');
    if (typeof input.tokenFile !== 'string' || !isAbsolute(input.tokenFile))
        throw bad('tokenFile must be an absolute path');
    return { url: url.origin, surface: input.surface, tokenFile: input.tokenFile };
}
/** A screenshot answer is a data URL of the whole window; anything above this is not one. */
const MAX_BODY = 8 * 1024 * 1024;
/** The embed reports every page change; the account is re-read at most this often per session. */
const OWNER_MEMO_MS = 15000;
const ROUTES = new Map([['/api/surface/register', 'POST'], ['/api/surface/state', 'POST'], ['/api/surface/events', 'POST'], ['/api/surface/result', 'POST'], ['/api/surface/poll', 'GET']]);
/** What the embed understands as "stand down": it stops, shows nothing and does not retry until it is revived. */
const STAND_DOWN = { revoked: true, actions: [] };
export class InjectRelay {
    config;
    isOwner;
    owners = new Map();
    constructor(config, isOwner) {
        this.config = config;
        this.isOwner = isOwner;
    }
    owner(req) {
        const now = Date.now(), key = createHash('sha256').update(req.headers.cookie ?? '').digest('hex');
        for (const [id, entry] of this.owners)
            if (entry.until <= now)
                this.owners.delete(id);
        const known = this.owners.get(key);
        if (known)
            return known.owner;
        const owner = this.isOwner(req).catch(() => false);
        if (this.owners.size < 256)
            this.owners.set(key, { until: now + OWNER_MEMO_MS, owner });
        return owner;
    }
    /** `samePage`: the request carries this server's page session and comes from its own origin. */
    async handle(req, res, target, samePage) {
        const answer = (status, value) => { if (!res.headersSent && !res.destroyed) {
            res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...(status === 413 ? { Connection: 'close' } : {}) });
            res.end(JSON.stringify(value));
        } };
        if (ROUTES.get(target) !== req.method) {
            answer(404, { error: 'Not found' });
            return;
        }
        if (!this.config || !samePage || !await this.owner(req)) {
            req.resume();
            answer(200, STAND_DOWN);
            return;
        }
        const gone = new AbortController();
        res.once('close', () => { if (!res.writableEnded)
            gone.abort(); });
        try {
            const chunks = [];
            let size = 0;
            for await (const part of req) {
                size += part.length;
                if (size > MAX_BODY) {
                    answer(413, { error: 'Request too large' });
                    return;
                }
                chunks.push(part);
            }
            const token = (await readFile(this.config.tokenFile, 'utf8')).trim();
            const reply = await fetch(this.config.url + target, { method: req.method, signal: gone.signal, headers: { 'Content-Type': 'application/json', 'X-Inject-Surface': this.config.surface, 'X-Inject-Token': token }, ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) });
            answer(reply.status, await reply.json());
        }
        catch {
            answer(502, { error: 'Lyra bridge unavailable' });
        }
    }
}
//# sourceMappingURL=inject.js.map