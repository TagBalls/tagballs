/* "Sign in to message" in Message's place where the room would refuse a guest's private message (a public game, and
   they haven't messaged you: lib/whisper.ts messageState). The site's sign-in in a new tab, so the game keeps going. */
import { signInHref } from '../lib/whisper';

export function SignInToMessage({ className, role, onClick }: { className?: string; role?: string; onClick?: () => void }) {
  return (
    <a className={className} role={role} href={signInHref()} target="_blank" rel="noopener" data-testid="signin-message" onClick={onClick}>
      Sign in to message
    </a>
  );
}
