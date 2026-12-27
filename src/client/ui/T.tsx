/* A message with parts the page draws: <T m={t.rich('key', params, { link: (x) =>
   <Link to="/account">{x}</Link> })} />. The translation decides where the parts go; the page decides what they are.
   A value may be an element too ({ who: <PlayerName ... /> }). */
import { cloneElement, isValidElement, type ReactNode } from 'react';

export function T({ m }: { m: readonly unknown[] }) {
  return <>{m.map((x, i) => (isValidElement(x) ? cloneElement(x, { key: i }) : (x as ReactNode)))}</>;
}
