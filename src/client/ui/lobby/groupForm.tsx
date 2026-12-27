/* A group's custom game settings in the one lobby's form (ui/lobby/setupForm.tsx): on the group page
   (pages/GroupLobby.tsx) and in a game's group settings (ui/groupLive.tsx, through ui/groupSettings.tsx PrivateSettings).
   Changes go to the group (server/groups.ts settings); while its game is on, each label says when it applies. */
import type { ReactNode } from 'react';
import type { GroupView } from '../../../shared/groups';
import type { RoomSettings } from '../../../shared/protocol';
import { rememberSetup } from '../../lib/setup';
import { When, whenOf } from '../groupSettings';
import { SetupForm, type SetupPatch } from './setupForm';

type Act = (a: string, b?: Record<string, unknown>) => Promise<unknown>;

export function GroupSetupForm({ view, lead, act, mapExtra, gameExtra, setups }: { view: GroupView; lead: boolean; act: Act; mapExtra?: ReactNode; gameExtra?: ReactNode; setups?: ReactNode }) {
  const s = view.priv;
  const set = (patch: SetupPatch) => {
    const { pool: _pool, switching, ...rest } = patch;
    const priv: Record<string, unknown> = { ...rest };
    /* (fair, the default, is kept as none) */
    if ('switching' in patch) priv.switching = switching === 'fair' ? null : switching;
    if (!Object.keys(priv).length) return;
    void act('settings', { priv });
    /* the leader's changes are the setup their next custom game starts from (lib/setup.ts), as the room's lobby's were */
    rememberSetup(s as unknown as RoomSettings, priv as Partial<RoomSettings>);
  };
  const tagged = !!whenOf(view);
  const tag = tagged ? (k: string) => <When view={view} k={k} /> : undefined;
  return (
    <SetupForm
      v={{ ...s, list: s.list ?? null, switching: s.switching ?? 'fair' }}
      canEdit={lead}
      humans={view.members.length}
      pickedBy={view.members.find((m) => m.id === view.leader)?.name}
      set={set}
      tag={tag}
      sandboxOption
      ease={false}
      mapExtra={mapExtra}
      gameExtra={gameExtra}
      setups={setups}
      mapsCount={s.queue?.maps.length || undefined}
      rulesNote={tagged ? <p className="gs-rules-note muted small lb-span">Advanced rules: respawn, powerup and boost timings and overtime apply now, the rest next game.{view.next?.includes('rules') ? <span className="gs-when wait">Changed</span> : null}</p> : null}
    />
  );
}
