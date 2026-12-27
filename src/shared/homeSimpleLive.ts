const HOME_SIMPLE_LIVE = true;
const g = globalThis as { __TB_HOME_SIMPLE?: boolean };
export const homeSimpleOn = (): boolean => g.__TB_HOME_SIMPLE ?? HOME_SIMPLE_LIVE;
