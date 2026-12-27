const OTHERS_SWING_LIVE = true;
const OTHERS_TRUST_LIVE = true;

const g = globalThis as { __TB_OTHERS_CALM?: Record<string, boolean>; process?: { env?: Record<string, string | undefined> } };
const on = (name: string, live: boolean) => {
  const o = g.__TB_OTHERS_CALM?.[name];
  if (typeof o === 'boolean') return o;
  const e = g.process?.env?.[`TB_OTHERS_${name}`];
  return e === '1' ? true : e === '0' ? false : live;
};
export const OTHERS_SWING_ON = on('SWING', OTHERS_SWING_LIVE);
const OTHERS_COAST_ON = on('COAST', false);
const OTHERS_TRUST_ON = on('TRUST', OTHERS_TRUST_LIVE);
