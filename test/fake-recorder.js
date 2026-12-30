// A pretend recorder for tests: RTSP DESCRIBE with Digest or Basic login.
import net from 'node:net';
import { createHash } from 'node:crypto';

const md5 = s => createHash('md5').update(s).digest('hex');

export async function fakeRecorder({ user = 'view', password = 'secret', auth = 'digest', paths, hevc = [], forbid = [] }) {
  const log = { refused: 0, requests: [] };
  const server = net.createServer(socket => {
    socket.on('error', () => {});
    socket.on('data', data => {
      const text = data.toString();
      const [method, uri] = text.split(' ');
      const u = new URL(uri);
      const path = u.pathname + u.search;
      const cseq = /CSeq: (\d+)/.exec(text)[1];
      const header = /Authorization: (.*)\r\n/.exec(text)?.[1];
      log.requests.push(`${method} ${path}`);
      const reply = (status, extra = '', body = '') => socket.write(`RTSP/1.0 ${status}\r\nCSeq: ${cseq}\r\n${extra}Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
      let good = false;
      if (header && auth === 'basic') good = header === 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');
      if (header && auth === 'digest') {
        const get = k => new RegExp(`\\b${k}="([^"]*)"`).exec(header)?.[1];
        const ha1 = md5(`${user}:rec:${password}`), ha2 = md5(`${method}:${get('uri')}`);
        good = get('response') === md5(`${ha1}:abc:${ha2}`);
      }
      if (!good) {
        if (header) log.refused++;
        return reply('401 Unauthorized', auth === 'basic' ? 'WWW-Authenticate: Basic realm="rec"\r\n' : 'WWW-Authenticate: Digest realm="rec", nonce="abc"\r\n');
      }
      if (forbid.includes(path)) return reply('403 Forbidden');
      if (!paths.includes(path)) return reply('404 Not Found');
      const codec = hevc.includes(path) ? 'H265' : 'H264';
      reply('200 OK', 'Content-Type: application/sdp\r\n', `v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 ${codec}/90000\r\n`);
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, log, close: () => server.close() };
}
