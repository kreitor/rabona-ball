/**
 * Dev-server API for Pitchside (tools/pitchside.html), the teams and players tool. Only active under `npm run dev`;
 * it reads and writes the files the game loads:
 *
 *   GET    /__pitchside/teams       every team in public/assets/teams (index.json order)
 *   GET    /__pitchside/teams/:id/logo.svg   a team's logo, read from disk (new files may not be
 *                                             in Vite's public file list yet)
 *   PUT    /__pitchside/teams/:id   write <id>/team.json (and logo.svg if sent); adds new ids to index.json
 *   DELETE /__pitchside/teams/:id   remove <id>/ and its index.json entry
 */
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

const PREFIX = '/__pitchside/teams';
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function pitchsideApi(root: string): Plugin {
  const dir = path.join(root, 'public/assets/teams');
  const indexFile = path.join(dir, 'index.json');

  const readIndex = (): string[] =>
    fs.existsSync(indexFile)
      ? (JSON.parse(fs.readFileSync(indexFile, 'utf8')) as { teams: string[] }).teams
      : [];
  const writeIndex = (teams: string[]) =>
    fs.writeFileSync(indexFile, `${JSON.stringify({ teams }, null, 2)}\n`);

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  };
  const readBody = (req: IncomingMessage) =>
    new Promise<string>((resolve, reject) => {
      let data = '';
      req.on('data', (chunk) => {
        data += chunk;
        if (data.length > 1_000_000) reject(new Error('Body too large'));
      });
      req.on('end', () => resolve(data));
      req.on('error', reject);
    });

  return {
    name: 'rabona-pitchside',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(PREFIX, async (req, res) => {
        try {
          const id = decodeURIComponent((req.url ?? '/').replace(/^\/+|\/+$/g, ''));
          if (req.method === 'GET' && !id) {
            const teams = readIndex()
              .filter((t) => fs.existsSync(path.join(dir, t, 'team.json')))
              .map((t) => JSON.parse(fs.readFileSync(path.join(dir, t, 'team.json'), 'utf8')) as unknown);
            return send(res, 200, { teams });
          }
          const logo = /^(.+)\/logo\.svg$/.exec(id.split('?')[0]);
          if (req.method === 'GET' && logo && ID.test(logo[1])) {
            const file = path.join(dir, logo[1], 'logo.svg');
            if (!fs.existsSync(file)) return send(res, 404, { error: 'No logo' });
            res.setHeader('Content-Type', 'image/svg+xml');
            res.setHeader('Cache-Control', 'no-store');
            return res.end(fs.readFileSync(file));
          }
          if (!ID.test(id)) return send(res, 400, { error: `Bad team id "${id}"` });
          const teamDir = path.join(dir, id);

          if (req.method === 'PUT') {
            const body = JSON.parse(await readBody(req)) as {
              team?: { format?: string; id?: string };
              logoSvg?: string;
            };
            const team = body.team;
            if (!team || team.format !== 'rabona-team' || team.id !== id) {
              return send(res, 400, {
                error: 'Expected { team } with format "rabona-team" and a matching id',
              });
            }
            fs.mkdirSync(teamDir, { recursive: true });
            fs.writeFileSync(path.join(teamDir, 'team.json'), `${JSON.stringify(team, null, 2)}\n`);
            if (typeof body.logoSvg === 'string' && body.logoSvg.trim().startsWith('<svg')) {
              fs.writeFileSync(path.join(teamDir, 'logo.svg'), body.logoSvg);
            }
            const index = readIndex();
            if (!index.includes(id)) writeIndex([...index, id]);
            return send(res, 200, { ok: true });
          }

          if (req.method === 'DELETE') {
            fs.rmSync(teamDir, { recursive: true, force: true });
            writeIndex(readIndex().filter((t) => t !== id));
            return send(res, 200, { ok: true });
          }
          return send(res, 405, { error: 'Method not allowed' });
        } catch (err) {
          return send(res, 500, { error: String(err) });
        }
      });
    },
  };
}
