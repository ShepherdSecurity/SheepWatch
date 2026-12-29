// The video engine's (go2rtc) settings. No password is ever written to the file: the file holds ${NAME}
// placeholders and the real values travel in the engine's environment.
import { randomBytes } from 'node:crypto';

export const MODULES = ['api', 'ws', 'rtsp', 'mp4'];
const ALLOWED = /^(rtsp|rtsps|rtspx):\/\/[^\s"\\]+$/i;

export const isCameraAddress = url => typeof url === 'string' && ALLOWED.test(url);

export const randomSecret = () => randomBytes(24).toString('hex');

/**
 * @param port    free port on 127.0.0.1
 * @param streams {name, url}[]; url may hold a camera password
 * @returns {{config: string, env: Record<string,string>, username: string, password: string}}
 */
export function buildEngine({ port, streams = [], username = randomSecret(), password = randomSecret() }) {
  const env = { SW_API_USER: username, SW_API_PASS: password };
  const list = {};
  streams.forEach((s, i) => {
    if (!/^[A-Za-z0-9_-]+$/.test(s.name)) throw new Error('Bad stream name');
    if (!isCameraAddress(s.url)) throw new Error('Only rtsp, rtsps and rtspx camera addresses are allowed');
    env[`SW_CAM_${i}`] = s.url;
    list[s.name] = '${SW_CAM_' + i + '}';
  });
  const config = JSON.stringify({
    app: { modules: MODULES },
    api: { listen: `127.0.0.1:${port}`, username: '${SW_API_USER}', password: '${SW_API_PASS}', local_auth: true, allow_paths: ['/api/ws'] },
    rtsp: { listen: '' },
    streams: list,
  }, null, 2);
  return { config, env, username, password };
}
