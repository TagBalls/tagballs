import './about.css';
import { Link } from '../ui/bits';
import { MUSIC_TRACKS } from '../../shared/musicTracks';

export default function About() {
  return (
    <div className="page about">
      <header className="about-head">
        <span className="about-balls" aria-hidden>
          <i className="r" />
          <i className="b" />
        </span>
        <h1>About TagBalls</h1>
        {/* the name's two-word spelling, once, for people who search it that way (shared/seoCore.ts ALT_NAMES) */}
        <p className="about-what">TagBalls, also written Tag Balls, is a team ball game you play in your browser.</p>
      </header>

      <section className="panel about-card">
        <p>Two teams play capture the flag and neutral flag, in casual or ranked games.</p>
        <p>It is free to play, with no ads. Accounts are for people 13 and over.</p>
      </section>

      <section className="about-credits" id="contact">
        <span className="eyebrow">Contact</span>
        <p><a href="mailto:contact@tagballs.example" data-testid="about-contact">contact@tagballs.example</a></p>
      </section>

      {/* the full policy is /privacy (pages/Legal.tsx; server/ipLinks.ts keeps IPs for IP_KEEP_DAYS) */}
      <section className="about-credits" id="privacy">
        <span className="eyebrow">Terms and privacy</span>
        <p><Link to="/terms">Terms</Link> · <Link to="/privacy">Privacy</Link></p>
      </section>

      {/* the emoji art's licence and the crowd recordings' (CC BY) ask for these credits */}
      <section className="about-credits" id="sounds">
        <span className="eyebrow">Credits</span>
        <p>
          Emotes use <a href="https://github.com/jdecked/twemoji" target="_blank" rel="noreferrer">Twemoji</a> by Twitter and contributors (
          <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC-BY 4.0</a>). Some sounds are recordings
          by others under free licences: <a href="/sounds/CREDITS.md" target="_blank" rel="noreferrer">sound credits</a>.
        </p>
      </section>

      {/* every music track, from the record the player reads (shared/musicTracks.ts); CC BY asks for these */}
      <section className="about-credits" id="music">
        <span className="eyebrow">Music</span>
        <ul className="about-music" data-testid="about-music">
          {MUSIC_TRACKS.map((t) => (
            <li key={t.file}>
              <a href={t.source} target="_blank" rel="noreferrer">{t.title}</a> by {t.artist} · {t.genre} ·{' '}
              <a href={t.licenceUrl} target="_blank" rel="noreferrer">{t.licence}</a>{t.credit ? ` · ${t.credit}` : ''}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
