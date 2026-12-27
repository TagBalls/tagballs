import { useEffect, useState } from 'react';
import { createPrivateGame } from '../lib/api';
import { isOnline } from '../lib/net';
import { navigate } from '../lib/router';
import { regionOf } from '../lib/regionWord';
import { savePending, takePending } from '../lib/setup';
import type { BotLevel } from '../../shared/protocol';
import { LoadWait } from '../ui/loadWait';
import { linkNote } from '../lib/playLinkGate';

const LEVELS: BotLevel[] = ['rookie', 'regular', 'elite', 'expert'];

interface BotGameOpts { mapId?: string; bots?: string | null; size?: number; region?: string | null }

/* makes the game and says where it is (/g/<code>); its setup (your last one, with bots on) waits for its lobby */
async function startBotGame(o: BotGameOpts = {}): Promise<string> {
  const mapId = o.mapId && /^[a-z0-9-]{1,40}$/.test(o.mapId) ? o.mapId : undefined;
  /* a link's region (`/bots?region=oc`): this game only, never saved; an unknown one says so and uses your Server setting */
  const r = o.region != null && o.region.trim() ? regionOf(o.region) : undefined;
  if (r === null) linkNote(`No region called ${o.region!.trim().slice(0, 24)}. Your server setting instead.`);
  const region = r && r !== 'auto' ? r : undefined;
  let code: string;
  try {
    code = await createPrivateGame({ mapId, region });
  } catch (e) {
    /* (a map that's gone: your usual one, and a play link's line says so: lib/playLink.ts) */
    if (!mapId) throw e;
    code = await createPrivateGame({ region });
    linkNote(`No map called ${mapId}. Your usual map instead.`);
  }
  const setup = takePending(code) ?? {};
  const botLevel = LEVELS.includes(o.bots as BotLevel) ? (o.bots as BotLevel) : setup.botLevel && setup.botLevel !== 'trainee' ? setup.botLevel : 'regular';
  const teamSize = o.size && o.size >= 1 && o.size <= 4 ? Math.round(o.size) : setup.teamSize ?? 2;
  savePending(code, { ...setup, ...(mapId ? { mapId } : {}), bots: true, botLevel, teamSize });
  return `/g/${code}`;
}

/* /practice and /practice/play (old links): straight on to a bot game, never a dead end */
export default function BotGame() {
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!isOnline()) return void navigate('/', true);
    const q = new URLSearchParams(location.search);
    let live = true;
    startBotGame({ mapId: q.get('map') ?? undefined, bots: q.get('bots'), size: Number(q.get('size')) || undefined, region: q.get('region') }).then(
      (to) => live && navigate(to, true),
      (e) => live && setErr((e as Error).message),
    );
    return () => {
      live = false;
    };
  }, []);
  return <LoadWait variant="full" step="Making a game with bots" error={err || undefined} errorTitle="Couldn’t make the game" back="/" backLabel="Home" />;
}
