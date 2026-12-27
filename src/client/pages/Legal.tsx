import './legal.css';
import { Link } from '../ui/bits';
import { CHAT_KEEP } from '../../shared/social';
import { TEAM_CHAT_KEEP } from '../../shared/teams';
import { FEEDBACK_KEEP_DAYS } from '../../shared/feedback';
import { IP_KEEP_DAYS } from '../../shared/adminAudit';
import { DELETE_UNDO_DAYS, NAME_HOLD_DAYS } from '../../shared/privacyLive';
import { EnglishOnly } from '../ui/langPick';

const UPDATED = 'December 1, 2026';
const CONTACT = <a href="mailto:contact@tagballs.example">contact@tagballs.example</a>;

function Draft() {
  return null;
}

export function Privacy() {
  return (
    <article className="page legal" data-testid="privacy-page">
      <header className="legal-head">
        <h1>Privacy</h1>
        <p className="muted">Updated {UPDATED}</p>
        <Draft />
        <EnglishOnly />
      </header>

      <section className="panel legal-card legal-short">
        <h2>In short</h2>
        <ul>
          <li>No ads. We don’t sell or share your personal information.</li>
          <li>No tracking cookies and no outside analytics. Before you sign in, your browser keeps only what a feature you use needs.</li>
          <li>Voice chat is never recorded.</li>
          <li>Download your data or delete your account any time from <Link to="/account">Account</Link>.</li>
        </ul>
      </section>

      <section className="legal-card">
        <h2>Who we are</h2>
        <p>TagBalls is run by Example, Inc., California, USA. Questions or requests: {CONTACT}.</p>
      </section>

      <section className="legal-card">
        <h2>What we keep</h2>
        <h3>Your account</h3>
        <p>Your name and display name, when you confirmed you’re 13 or older (and your age range if you gave one before), your settings, flairs, items and balances, a country flag if you choose one, friends, blocks and ignores. With Google sign-in we keep Google’s id for your account, not your email. With a name and password we keep a hash of the password, never the password.</p>
        <h3>Playing</h3>
        <p>Your games and stats, ratings and records, maps you make, comments, wall posts, gifts, clips and replays you share. {<>Games are recorded in your browser; a replay reaches us only if you share it. Shared replays and home page clips keep no player chat, and none of your own end-of-game numbers.</>}</p>
        <h3>Chat</h3>
        <ul>
          <li>Private messages: until either account is deleted.</li>
          <li>Global chat: the last {CHAT_KEEP} lines on the site. Team chat: the last {TEAM_CHAT_KEEP} lines a team.</li>
          <li>Group chat: never saved. Lines are held in memory while the group exists.</li>
          <li>{'Game chat and waiting line chat: not stored, only passed on while you play.'}</li>
          <li>Someone who joins a game, group, team, waiting line or shared map only sees chat from after they joined.</li>
          <li>A message someone reports is kept for moderators.</li>
        </ul>
        <h3>Voice</h3>
        <p>Voice goes straight between the browsers of friends and of players in the same private group. Everyone else, and every guest, connects only through Cloudflare’s relay, so other players never see your network address. Guests can listen to voice in games but not talk. We never record or store it.</p>
        <h3>Purchases</h3>
        <p>Payments go through Stripe’s checkout page. We keep what you bought, the amount, the date and Stripe’s payment ids. Stripe handles your card and email under <a href="https://stripe.com/privacy" target="_blank" rel="noreferrer">Stripe’s privacy policy</a>.</p>
        <h3>Security and running the site</h3>
        <ul>
          <li>IP addresses linked to accounts and guests: up to {IP_KEEP_DAYS} days, to stop abuse and ban evasion.</li>
          <li>Visit and player counts: one a day per person, from your account, a salted hash of your IP, or for a guest who joined a game, a salted hash of the random id their seat uses. The hashes never leave our servers.</li>
          <li>The country you connect from, never your city or IP: on your account, on purchases, and in counts of players by country and game server.</li>
          <li>Errors and dropped connections: without names, emails or IP addresses, kept up to 14 days.</li>
          <li>Feedback you send: {FEEDBACK_KEEP_DAYS} days, unless we keep a report to fix something.</li>
          <li>Push notifications, if you turn them on: your browser’s push address.</li>
        </ul>
      </section>

      <section className="legal-card">
        <h2>In your browser</h2>
        <p>No cookies until you sign in. Then:</p>
        <ul>
          <li><code>tb_session</code> keeps you signed in, up to 180 days or until you sign out.</li>
          <li><code>tb_who</code> speeds up requests while you’re signed in, 1 hour.</li>
        </ul>
        <p>Local storage holds settings you change and things you make (map drafts, replays, clips). A guest who joins a game, group or the waiting line gets a random id so their seat follows them between pages. The site also saves its own files so it loads fast and plays offline.</p>
        <p>Pages load nothing from other companies, with two exceptions you start yourself: Google’s sign-in button on the sign-in page, and Stripe’s checkout page when you buy something. Fonts come from us.</p>
      </section>

      <section className="legal-card">
        <h2>Why we use it</h2>
        <ul>
          <li>To run the game and your account, as you asked us to.</li>
          <li>To keep it safe and fair: moderation, cheating and abuse checks, IP addresses.</li>
          <li>To keep payment records the law requires.</li>
          <li>To count visits and fix problems, without tracking you.</li>
        </ul>
      </section>

      <section className="legal-card">
        <h2>Who sees it</h2>
        <p>Other players see your name, profile, stats, games, maps and what you post or say. These companies process data for us to run the site:</p>
        <ul>
          <li>Cloudflare: hosting, storage and the voice relay.</li>
          <li>The company that hosts our Dedicated game servers.</li>
          <li>Google: sign-in.</li>
          <li>Stripe: payments.</li>
          <li>Your browser’s push service, if you turn on notifications.</li>
        </ul>
        <p>Accounts and game records are stored in the western United States. Games run on the server nearest you or the region you pick, which can be outside the US.</p>
        <p>We disclose information only when the law requires it.</p>
      </section>

      <section className="legal-card" id="children">
        <h2>Children</h2>
        <p>Accounts are for people 13 and over. If we learn an account belongs to someone younger than 13, we close it and delete its data. To tell us about a child’s account, or for a parent to see or delete one: {CONTACT}.</p>
        <p>If your account was closed by mistake, write to the same address.</p>
      </section>

      <section className="legal-card" id="rights">
        <h2>Your choices</h2>
        <ul>
          <li><strong>Download your data:</strong> Account, Download my data. A JSON file of what we keep about your account.</li>
          <li><strong>Delete your account:</strong> Account, Delete account. You’re signed out everywhere and have {DELETE_UNDO_DAYS} days to change your mind by signing in. Then your account, stats, messages, friends and items go. Maps you published stay up as “Deleted player”. Map backups keep copies for about 90 days after deletion, and a restore from them never brings back a deleted account or anything you deleted. We keep payment records for accounting and moderation records about abuse. Your name stays reserved for {NAME_HOLD_DAYS} days so nobody can pose as you.</li>
          <li><strong>Correct it:</strong> change your name and settings any time, or write to us.</li>
          <li><strong>Settings:</strong> hide when you’re online, stop saving your stats, stop recording games in your browser.</li>
          <li><strong>Privacy choices:</strong> Settings, Privacy. Choose who can post on or see your wall, send you gifts or see them, message you, invite you, and see when you’re online.</li>
        </ul>
        <p>In the EU and UK you can also object to how we use your data and complain to your data protection authority. In California you have the right to know, delete and correct your information, and not to be treated differently for using these rights.</p>
        <p>We don’t sell or share personal information, so there’s nothing to opt out of. We don’t track you across other sites, so browser Do Not Track and Global Privacy Control signals change nothing here.</p>
      </section>

      <section className="legal-card">
        <h2>Changes</h2>
        <p>We’ll post changes here with a new date. Big changes get a notice on the site.</p>
      </section>

      <nav className="legal-links">
        <Link to="/terms" className="btn sm ghost">Terms</Link>
        <Link to="/account" className="btn sm ghost">Account</Link>
      </nav>
    </article>
  );
}

export function Terms() {
  return (
    <article className="page legal" data-testid="terms-page">
      <header className="legal-head">
        <h1>Terms</h1>
        <p className="muted">Updated {UPDATED}</p>
        <Draft />
        <EnglishOnly />
      </header>

      <section className="legal-card">
        <h2>The deal</h2>
        <p>TagBalls is a free browser game run by Example, Inc., California, USA. By playing you agree to these terms and our <Link to="/privacy">privacy policy</Link>. TagBalls is an independent game, not affiliated with or endorsed by ClassicGame or its makers.</p>
      </section>

      <section className="legal-card">
        <h2>Accounts</h2>
        <ul>
          <li>You can play as a guest or with an account. Accounts are for people 13 and over.</li>
          <li>Keep your sign-in to yourself. You’re responsible for what happens on your account.</li>
          <li>Names that pose as someone else, or as staff, can be changed or removed.</li>
        </ul>
      </section>

      <section className="legal-card">
        <h2>Playing fair</h2>
        <ul>
          <li>No cheating, bots you control in public games, or exploiting bugs on purpose.</li>
          <li>No harassment, hate, threats, sexual content, spam, or sharing someone’s personal information.</li>
          <li>Nothing illegal.</li>
        </ul>
        <p>Moderators can remove content, mute, kick or ban accounts and networks that break these rules. Report a player or message from the game or their profile.</p>
      </section>

      <section className="legal-card">
        <h2>What you make</h2>
        <p>Maps, comments, posts, clips and replays you share stay yours. You let us host, show and share them on TagBalls, and let other players play and remix public maps. Published maps stay up if you delete your account, credited to “Deleted player”. Don’t upload what you don’t have the rights to. To report content that breaks the law or these terms: {CONTACT}.</p>
      </section>

      <section className="legal-card">
        <h2>The service</h2>
        <p>We’re always changing the game: modes, maps, items and balance change, and features come and go. TagBalls is provided as it is, without warranties, to the extent the law allows. [Limitation of liability, for the lawyer.]</p>
        <p>You can stop playing and delete your account any time. We can suspend or close accounts that break these terms.</p>
      </section>

      <section className="legal-card">
        <h2>Law and changes</h2>
        <p>[Governing law and where disputes go, for the lawyer.] We’ll post changes here with a new date; big changes get a notice on the site.</p>
        <p>Contact: {CONTACT}.</p>
      </section>

      <nav className="legal-links">
        <Link to="/privacy" className="btn sm ghost">Privacy</Link>
      </nav>
    </article>
  );
}
