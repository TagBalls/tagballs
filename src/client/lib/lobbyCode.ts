/* Join with a code (ui/lobbyBits.tsx JoinCode): what was typed, a code or a pasted link, to the page it opens; null when
   it is neither. No imports, so scripts/groups-lobby-test.ts checks it in Node. */
/* a group's code (6 letters and digits), alone or in a /group/ link */
export const groupPathOf = (text: string): string | null => {
  const m = /(?:^|\/group\/)([a-z0-9]{6})(?:[/?#].*)?$/i.exec(text);
  return m ? `/group/${m[1].toLowerCase()}` : null;
};
/* a custom game's code (6 lowercase letters and digits as the servers make them), alone or in a /g/ link */
export const gamePathOf = (text: string): string | null => {
  const m = /(?:^|\/g\/)(\w{3,40})(?:[/?#].*)?$/.exec(text);
  return m ? `/g/${m[1].toLowerCase()}` : null;
};
