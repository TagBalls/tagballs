import { socialState, subscribeSocial } from './social';
import { groupState, subscribeGroup } from './group';
import { getSettings } from './settings';
import { closedNow, dmKey } from './chatClosed';
import { dockAdd, dockOwner, keptOwnerCheck } from './chatDock';
import { currentMe, subscribeMe } from './me';

let started = false;
const seenMsg = new Set<number>();
let groupSeen = { code: '', id: 0 };

function look() {
  if (!currentMe()) return;
  const poll = socialState().poll;
  const closed = closedNow();
  if (poll && getSettings().liveMsg !== false) {
    for (const m of poll.messages) {
      if (seenMsg.has(m.id)) continue;
      seenMsg.add(m.id);
      const key = dmKey(m.from.name);
      if (key in closed && m.at <= closed[key]) continue;
      dockAdd({ kind: 'dm', name: m.from.name }, m.from);
    }
  }
  const g = groupState();
  const last = g.lines[g.lines.length - 1];
  if (!g.code) groupSeen = { code: '', id: 0 };
  else if (groupSeen.code !== g.code) groupSeen = { code: g.code, id: last?.id ?? 0 };
  else if (last && last.id > groupSeen.id) {
    const fresh = g.lines.filter((l) => l.id > groupSeen.id && !l.sys && l.from !== g.view?.you);
    groupSeen.id = last.id;
    const key = `group:${g.code}`;
    if (fresh.length && !(key in closed && fresh[fresh.length - 1].at <= closed[key])) dockAdd({ kind: 'group' });
  }
}

function account() {
  const me = currentMe();
  /* (still loading: nothing yet) */
  if (me === undefined) return;
  dockOwner(me ? me.name : '');
  /* (kept chats: only this account's) */
  keptOwnerCheck();
  if (me) look();
}

export function startChatBubbles() {
  if (started) return;
  started = true;
  subscribeMe(account);
  subscribeSocial(look);
  subscribeGroup(look);
  account();
}
