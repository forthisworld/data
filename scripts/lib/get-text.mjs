/**
 * Fetches a page from a server that leaves the middle certificates out of its chain (the Karnataka
 * Assembly's and the Gazette of India's do). Browsers and curl on Windows fetch the missing ones from the address each
 * certificate gives for its issuer; Node and curl on Linux do not, and refuse the connection.
 *
 * This does what browsers do. Checking is never switched off: every certificate must be signed by the
 * next, and the last by a root this machine already trusts, or the request fails.
 */
import https from 'node:https';
import tls from 'node:tls';
import { X509Certificate } from 'node:crypto';

const MAX_LINKS = 4;

/** The text at `url`. */
export const getText = async (url, userAgent) => (await getBytes(url, userAgent)).toString('utf8');

/** The file at `url`. Fetches missing middle certificates only when the plain request fails for want of them. */
export async function getBytes(url, userAgent) {
    const headers = { 'user-agent': userAgent };
    try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(60_000) });
        if (!res.ok) throw new Error(`${url}: ${res.status}`);
        return Buffer.from(await res.arrayBuffer());
    } catch (e) {
        if (e?.cause?.code !== 'UNABLE_TO_VERIFY_LEAF_SIGNATURE') throw e;
        const { hostname, port } = new URL(url);
        const middle = await missingCertificates(hostname, Number(port) || 443);
        return await getWith(url, headers, [...tls.rootCertificates, ...middle.map(c => c.toString())]);
    }
}

function getWith(url, headers, ca) {
    return new Promise((ok, fail) => {
        https.get(url, { headers, ca, timeout: 60_000 }, res => {
            if (res.statusCode !== 200) { res.resume(); return fail(new Error(`${url}: ${res.statusCode}`)); }
            const parts = [];
            res.on('data', d => parts.push(d)).on('end', () => ok(Buffer.concat(parts))).on('error', fail);
        }).on('timeout', function () { this.destroy(new Error(`${url}: timed out`)); }).on('error', fail);
    });
}

/** The certificates between the server's own and a trusted root, each link's signature checked. */
async function missingCertificates(host, port) {
    const roots = tls.rootCertificates.map(c => new X509Certificate(c));
    let cert = await serverCertificate(host, port);
    const found = [];
    for (let i = 0; i <= MAX_LINKS; i++) {
        const signs = parent => cert.checkIssued(parent) && cert.verify(parent.publicKey);
        if (roots.some(signs)) return found;
        const from = /CA Issuers - URI:(http:\/\/\S+)/.exec(cert.infoAccess ?? '')?.[1];
        if (!from) break;
        const res = await fetch(from, { signal: AbortSignal.timeout(30_000) });
        if (!res.ok) throw new Error(`${from}: ${res.status}`);
        const parent = new X509Certificate(Buffer.from(await res.arrayBuffer()));
        if (!parent.ca || !signs(parent)) break;
        found.push(parent);
        cert = parent;
    }
    throw new Error(`${host}: its certificate does not lead to a trusted root`);
}

/** Reads the server's certificate only. Nothing is sent or read over this unchecked connection. */
function serverCertificate(host, port) {
    return new Promise((ok, fail) => {
        const s = tls.connect({ host, port, servername: host, rejectUnauthorized: false, timeout: 30_000 }, () => {
            const raw = s.getPeerCertificate().raw;
            s.destroy();
            if (raw) ok(new X509Certificate(raw)); else fail(new Error(`${host}: sent no certificate`));
        });
        s.on('timeout', () => s.destroy(new Error(`${host}: timed out`))).on('error', fail);
    });
}
