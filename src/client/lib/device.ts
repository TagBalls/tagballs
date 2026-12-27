/* Phones and tablets: a touch screen with no mouse. They watch and chat for now (no playing without a keyboard). */
export const isTouch = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches && !window.matchMedia('(pointer: fine)').matches;
