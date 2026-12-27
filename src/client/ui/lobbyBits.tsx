import { useState } from 'react';
import { fmtCount, fullCount } from '../../shared/compactCount';
import { navigate } from '../lib/router';
export { gamePathOf, groupPathOf } from '../lib/lobbyCode';

/* "3 groups · 11 players right now", or `none` at zero; null while the first answer is on its way */
export function LobbyCount({ n, players, one, many, none, testid }: { n: number | null; players: number; one: string; many: string; none: string; testid: string }) {
  if (n === null) return <p className="lobby-count muted" data-testid={testid} aria-busy="true">&nbsp;</p>;
  if (n === 0) return <p className="lobby-count muted" data-testid={testid} data-n="0" data-players="0">{none}</p>;
  return (
    <p className="lobby-count" data-testid={testid} data-n={n} data-players={players} title={`${fullCount(n)} ${n === 1 ? one : many}, ${fullCount(players)} ${players === 1 ? 'player' : 'players'}`}>
      <b>{fmtCount(n)}</b> {n === 1 ? one : many} · <b>{fmtCount(players)}</b> {players === 1 ? 'player' : 'players'} right now
    </p>
  );
}

/* Join with a code: `toPath` turns what was typed (a code, or a link with one in it) into the page to open, or null */
export function JoinCode({ label, toPath, bad, testid }: { label: string; toPath: (text: string) => string | null; bad: string; testid: string }) {
  const [text, setText] = useState('');
  const [err, setErr] = useState(false);
  const go = () => {
    const to = toPath(text.trim());
    if (!to) return setErr(true);
    navigate(to);
  };
  return (
    <form
      className="lobby-code"
      data-testid={testid}
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <input
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setErr(false);
        }}
        placeholder={label}
        aria-label={label}
        aria-invalid={err || undefined}
        autoComplete="off"
        spellCheck={false}
        maxLength={200}
        data-testid={`${testid}-input`}
      />
      <button type="submit" className="btn sm" disabled={!text.trim()} data-testid={`${testid}-go`}>Join</button>
      {err && <span className="lobby-code-err small" role="alert">{bad}</span>}
    </form>
  );
}
