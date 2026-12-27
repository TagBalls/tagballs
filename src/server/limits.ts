/* Every number that holds back abuse, by name. limits.json holds EXAMPLE values, not the ones of the running game.
   Set your own before you open a server to the public. */
import L from './limits.json';
export const limit = (name: keyof typeof L): number => L[name];
