export const RW = {
  came: 'Came in',
  even: 'Even match',
  fav: (team: string, n: number) => `${team} favoured ${n}%`,
  win: (n: string) => `Win ${n}`,
  lose: (n: string) => `Lose ${n}`,
  capped: (n: number) => `No gain on a win: ${n} wins over them today`,
  cappedNet: 'No gain on a win today',
  covered: 'Loss costs nothing',
  placement: (n: number, of: number) => `Placement ${n} of ${of}`,
  why: (n: number) => `Expected ${n}% to win.`,
  match: 'Match',
};
