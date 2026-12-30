// Just enough RTSP to ask "is there a picture here?": DESCRIBE, with Basic or Digest login.
import net from 'node:net';
import tls from 'node:tls';
import { createHash, randomBytes } from 'node:crypto';

const hash = (alg, text) => createHash(alg).update(text).digest('hex');

export function parseChallenges(values) {
  return values.map(v => {
    const [, scheme, rest = ''] = /^\s*(\S+)\s*(.*)$/s.exec(v) ?? [];
    const params = {};
    for (const m of rest.matchAll(/(\w+)\s*=\s*(?:"([^"]*)"|([^\s,]*))/g)) params[m[1].toLowerCase()] = m[2] ?? m[3];
    return { scheme: String(scheme).toLowerCase(), params };
  });
}

export function authorization(challenges, user, password, uri, cnonce = randomBytes(8).toString('hex')) {
  const digests = challenges.filter(c => c.scheme === 'digest');
  const d = digests.find(c => /sha-256/i.test(c.params.algorithm ?? '')) ?? digests.find(c => /^(md5)?$/i.test(c.params.algorithm ?? ''));
  if (d) {
    const { realm = '', nonce = '', qop, opaque, algorithm } = d.params;
    const alg = /sha-256/i.test(algorithm ?? '') ? 'sha256' : 'md5';
    const ha1 = hash(alg, `${user}:${realm}:${password}`), ha2 = hash(alg, `DESCRIBE:${uri}`);
    const auth = qop && /\bauth\b/.test(qop);
    const response = hash(alg, auth ? `${ha1}:${nonce}:00000001:${cnonce}:auth:${ha2}` : `${ha1}:${nonce}:${ha2}`);
    return `Digest username="${user}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}"`
      + (algorithm ? `, algorithm=${algorithm}` : '') + (opaque !== undefined ? `, opaque="${opaque}"` : '')
      + (auth ? `, qop=auth, nc=00000001, cnonce="${cnonce}"` : '');
  }
  if (challenges.some(c => c.scheme === 'basic')) return 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');
  return null;
}

export function videoCodec(sdp) {
  const video = /^m=video.*?(?=^m=|(?![\s\S]))/ms.exec(sdp)?.[0];
  if (!video) return null;
  if (/a=rtpmap:\d+\s+H265\//i.test(video) || /a=rtpmap:\d+\s+HEVC\//i.test(video)) return 'H265';
  if (/a=rtpmap:\d+\s+H264\//i.test(video)) return 'H264';
  return 'other';
}

function parseResponse(buf) {
  const end = buf.indexOf('\r\n\r\n');
  if (end < 0) return null;
  const [first, ...lines] = buf.subarray(0, end).toString('latin1').split('\r\n');
  const headers = {}, challenges = [];
  for (const l of lines) {
    const i = l.indexOf(':');
    if (i < 0) continue;
    const key = l.slice(0, i).trim().toLowerCase(), value = l.slice(i + 1).trim();
    if (key === 'www-authenticate') challenges.push(value); else headers[key] = value;
  }
  const total = end + 4 + (Number(headers['content-length']) || 0);
  if (buf.length < total) return null;
  return { status: Number(first.split(' ')[1]), headers, challenges, body: buf.subarray(end + 4, total).toString(), rest: buf.subarray(total) };
}

/**
 * @returns {Promise<{result:'ok'|'refused'|'empty'|'unreachable', codec?:string}>}
 * 'refused' means a login was actually sent and turned down (or one is needed and none can be sent).
 */
export function describe({ secure = false, host, port, path, user = '', password = '', timeout = 6000 }) {
  const uri = `rtsp${secure ? 's' : ''}://${host.includes(':') ? `[${host}]` : host}:${port}${path}`;
  return new Promise(resolve => {
    let buf = Buffer.alloc(0), cseq = 0, sent = 0, settled = false;
    const socket = secure ? tls.connect({ host, port, rejectUnauthorized: false }) : net.connect({ host, port });
    const finish = out => { if (settled) return; settled = true; socket.destroy(); resolve(out); };
    const send = auth => socket.write(`DESCRIBE ${uri} RTSP/1.0\r\nCSeq: ${++cseq}\r\nAccept: application/sdp\r\nUser-Agent: SheepWatch\r\n${auth ? `Authorization: ${auth}\r\n` : ''}\r\n`);
    socket.setTimeout(timeout, () => finish({ result: 'unreachable' }));
    socket.once(secure ? 'secureConnect' : 'connect', () => send());
    socket.on('error', () => finish({ result: 'unreachable' }));
    socket.on('close', () => finish({ result: 'unreachable' }));
    socket.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length > 1e6) return finish({ result: 'empty' });
      let r;
      while (!settled && (r = parseResponse(buf))) {
        buf = r.rest;
        if (r.status === 401) {
          const challenges = parseChallenges(r.challenges);
          const stale = challenges.some(c => String(c.params.stale).toLowerCase() === 'true');
          const auth = user && (sent === 0 || (sent === 1 && stale)) ? authorization(challenges, user, password, uri) : null;
          if (!auth) return finish({ result: 'refused' });
          sent++;
          send(auth);
        } else if (r.status === 200) {
          const codec = videoCodec(r.body);
          finish(codec ? { result: 'ok', codec } : { result: 'empty' });
        } else finish({ result: 'empty', status: r.status });
      }
    });
  });
}
