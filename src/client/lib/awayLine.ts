let line: string | null = null;
export const setAwayLine = (s: string | null) => {
  line = s;
};
export const awayLine = () => line;
