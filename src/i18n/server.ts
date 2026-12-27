/* Lines the rooms and World send (system chat, errors, toasts) carry a code and its values next to the English text
: { text, c: 'room.hostOnlyGame', p: { name } }. A page that knows the code shows it in
   its language (client/lib/i18n.ts serverText); an older page, or one that doesn't know the code, shows `text`. The
   English comes from en/server.ts, formatted here, so the text and the code can't say different things. */
import { formatMsg, type Params } from './format';
import en from './en/server';

export type ServerCode = Extract<keyof typeof en, string> extends `server.${infer C}` ? C : never;
/* values a line carries: names and numbers only (user content goes in as it is, never translated) */
export type LineParams = Record<string, string | number>;
interface ServerLine {
  text: string;
  c: ServerCode;
  p?: LineParams;
}

/* the English line and its code, to spread into a message: { t: 'chat', ...line('room.hostOnlyGame'), ... } */
function line(c: ServerCode, p?: LineParams): ServerLine {
  const text = formatMsg(en[`server.${c}` as keyof typeof en], p as Params | undefined, 'en');
  return p ? { text, c, p } : { text, c };
}
/* the same for { t: 'error', msg }: msg instead of text */
export function errLine(c: ServerCode, p?: LineParams): { msg: string; c: ServerCode; p?: LineParams } {
  const { text, ...rest } = line(c, p);
  return { msg: text, ...rest };
}
