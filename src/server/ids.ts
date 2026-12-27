import type { Sql } from './db';

/* Tables whose ids players see, link to or that other rows store, and whose rows get deleted; and every column
   elsewhere that holds their ids, as "table.column" (checked once, when a table's sequence starts). A constant: we own
   the schema, and a Durable Object's SQLite refuses schema introspection (PRAGMA table_info answered SQLITE_AUTH on
   the Worker, world-7). scripts/ids-never-reused-test.ts checks the lists against every CREATE TABLE and ADD COLUMN in
   src/server, so a new column holding these ids fails the test until it's added here. */
export const NEVER_REUSED: Record<string, { refs?: readonly string[]; json?: readonly [string, string][] }> = {
  users: {
    refs: [
    'activity.user_id', 'adventure_best.user_id', 'adventure_paid.user_id', 'adventure_runs.user_id', 'adventures.owner_id', 'admin_log.admin_id', 'admin_log.target_id', 'blocks.blocked_id', 'blocks.user_id', 'board_period.user_id', 'board_totals.user_id', 
    'builtin_removed.by_id', 'cap_times.user_id', 'communities.owner_id', 'community_chat.user_id', 'community_chat_mutes.by_id', 'community_chat_mutes.user_id', 'community_chat_read.user_id', 'community_declined.user_id', 'community_invites.by_id', 'community_invites.user_id', 'community_left.user_id', 'community_log.by_id', 'community_log.target_id',
    'community_members.user_id', 'community_post_kept.user_id', 'community_post_reacts.user_id', 'community_posts.user_id', 'community_removed.user_id', 'community_requests.user_id', 
    'credit_ledger.user_id', 'dm_cleared.other_id', 'dm_cleared.user_id', 'dm_day.user_id', 'erase_outbox.user_id', 'feedback.user_id',
    'flairs.user_id', 'forum_follows.user_id', 'forum_image_uses.user_id', 'forum_images.removed_by', 'forum_images.user_id', 'forum_people.user_id', 'forum_posts.real_id', 'forum_posts.user_id', 'forum_thanks.user_id', 'forum_threads.last_user_id', 'forum_threads.user_id',
    'forum_visits.user_id', 'friend_gen.user_id', 'friend_requests.from_id', 'friend_requests.to_id', 'friends.friend_id', 'friends.user_id',
    'game_people.user_id', 'game_players.user_id',
    'global_chat.user_id', 'group_configs.user_id',
    'hosted_games.host_id', 'hot_plays.user_id', 'hot_votes.user_id',
    'ignores.ignored_id', 'ignores.user_id', 'ip_bans.by_id', 'last_seen.user_id', 'leader_awards.user_id',
    'leaves.user_id', 'list_stars.user_id',
    'map_clears.user_id', 'map_comments.user_id', 'map_credit.claimed_by', 'map_deletions.author_id',
    'map_deletions.by_id', 'map_drafts.user_id', 'map_favs.user_id', 'map_files.user_id', 'map_folders.user_id',
    'map_image_bans.user_id', 'map_images.removed_by', 'map_images.user_id', 'map_lists.user_id', 'map_moves.from_id', 'map_moves.to_id',
    'map_noms.author_id', 'map_noms.by_id', 'map_pending_copies.user_id', 'map_pins.by_id', 'map_players.user_id', 'map_rate_marks.user_id', 'map_rank.author_id', 'map_publishes.user_id', 'map_reports.closed_by', 'map_restore_day.user_id',
    'map_reports.user_id', 'map_search.author_id', 'map_shares.owner_id', 'map_shares.user_id',
    'map_takedowns.by_id', 'map_templates.user_id', 'map_tests.author_id', 'map_versions.by_id', 'map_votes.user_id', 'maps.author_id',
    'message_reports.reporter_id', 'message_reports.sender_id', 'messages.from_id', 'messages.to_id',
    'mod_calls.caller_id', 'mod_calls.target_id', 'name_sfx.user_id', 'notifications.actor_id',
    'notifications.user_id', 'owned_items.user_id', 
    'play_days.user_id', 'play_meta.user_id',
    'prestige_log.user_id', 'queue_ratings.user_id', 'race_records.user_id',
    'ranked_match_players.user_id', 'ranked_ratings.user_id', 'ranked_seasons.user_id', 'rating_history.user_id', 'recent_plays.user_id', 'replay_shares.user_id',
    'season_ratings.user_id', 'ranked_match_players.user_id', 'ranked_net_wins.user_id', 'ranked_ratings.user_id', 'ranked_season_ends.user_id', 'ranked_seasons.user_id', 'sessions.user_id', 
    'showboat_stats.user_id', 'solo_budget.user_id', 'solo_logs.user_id', 'maker_clears.user_id', 'race_clears.user_id', 'clear_rooms.user_id', 'solo_runs.user_id', 'staff_roles.granted_by', 'staff_roles.user_id',
    'stamp_likes.user_id', 'stamps.user_id', 'classicgame_links.user_id', 'team_chat.user_id',
    'team_chat_read.user_id', 'team_invites.by_id', 'team_invites.user_id', 'team_members.user_id',
    'team_scrims.by_id', 'teams.created_by', 'thumbs.giver', 'thumbs.target', 'tp_legacy_claims.user_id', 
    'win_streaks.user_id',
    'xp_grants.user_id', 'xp_recount.user_id',
    /* (casualLeft.ts, kept on its own line) */
    'casual_left.user_id',
    /* clans (clans.ts), one column a line so a 3-way merge keeps each */
    'clan_declined.user_id',
    'clan_invites.by_id',
    'clan_invites.user_id',
    'clan_left.user_id',
    'clan_limits.user_id',
    'clan_members.user_id',
    'clan_removed.user_id',
    'clan_requests.user_id',
    'clan_teams.by_id',
    'clans.owner_id',
    /* course records across courses (courseRecords.ts; erased with the account by a trigger) */
    'rec_featured.by_id',
    'rec_first.user_id',
    'rec_owner.user_id',
    'rec_player.user_id',
    'rec_pts.user_id',
    ],
  },
  notifications: {},
  messages: { refs: ['message_reports.message_id'] },
  map_comments: {},
  map_versions: { refs: ['map_noms.version_id', 'map_pins.version_id', 'map_versions.restored'] },
  feedback: {},
  map_folders: { refs: ['map_files.folder_id', 'map_folders.parent_id'] },
  map_reports: {},
  team_chat: {},
  /* community chat lines (communityChat.ts): reports name them */
  community_chat: { refs: ['community_chat_read.last_id'] },
  /* communities (communities.ts): links, reports and staff log rows name them */
  communities: { refs: ['community_chat.community_id', 'community_chat_mutes.community_id', 'community_chat_read.community_id', 'community_declined.community_id', 'community_invites.community_id', 'community_left.community_id', 'community_log.community_id', 'community_members.community_id', 'community_names.community_id', 'community_post_kept.community_id', 'community_post_reacts.community_id', 'community_posts.community_id', 'community_removed.community_id', 'community_requests.community_id'] },
  /* community posts and replies (communityPosts.ts): reports name them, replies name their post */
  community_posts: { refs: ['community_post_kept.post_id', 'community_post_reacts.post_id', 'community_posts.parent_id'] },
  adventures: { refs: ['adventure_best.adv_id', 'adventure_maps.adv_id', 'adventure_paid.adv_id', 'adventure_runs.adv_id', 'adventure_vers.adv_id'] },
  adventure_runs: {},
  forum_threads: { refs: ['forum_follows.thread_id', 'forum_posts.thread_id'] },
  forum_posts: { refs: ['forum_images.post_id', 'forum_posts.reply_to', 'forum_thanks.post_id'] },
  chat_lines: {},
  /* clans (clans.ts): links, reports and staff log rows name them */
  clans: {
    refs: [
      'clan_declined.clan_id',
      'clan_invites.clan_id',
      'clan_left.clan_id',
      'clan_limits.clan_id',
      'clan_members.clan_id',
      'clan_names.clan_id',
      'clan_removed.clan_id',
      'clan_requests.clan_id',
      'clan_teams.clan_id',
    ],
  },
};

/* a referenced id this far past the table's highest is taken for some other number, not an id */
const REF_SLACK = 100_000;

const started = new WeakMap<Sql, Set<string>>();
const NAME = /^[a-z_]+$/;


/* Adventures (adventureRuns.ts): their columns on their own lines, as above. */
NEVER_REUSED.users.refs = [
  ...(NEVER_REUSED.users.refs ?? []),
  'adventure_budget.user_id',
  'adventure_held.user_id',
  'adventure_logs.user_id',
  'adventure_players.user_id',
];
NEVER_REUSED.adventures.refs = [
  ...(NEVER_REUSED.adventures.refs ?? []),
  'adventure_held.adv_id',
  'adventure_players.adv_id',
];

/* the highest id ever issued for `table`, as the sequence starts: its own highest, or a higher one still stored in a
   known column. Only plain reads of known tables: a table or column not made yet (a module's lazy schema) is skipped. */
function highestIssued(sql: Sql, table: string): number {
  const max = (q: string, ...p: unknown[]) => {
    try {
      const m = sql.get<{ m: number | null }>(q, ...p)?.m;
      return typeof m === 'number' ? m : 0;
    } catch {
      return 0;
    }
  };
  if (!NAME.test(table)) return 0;
  const own = max(`SELECT MAX(id) m FROM ${table}`);
  const spec = NEVER_REUSED[table] ?? {};
  let best = own;
  for (const ref of spec.refs ?? []) {
    const [t, c] = ref.split('.');
    if (!NAME.test(t) || !NAME.test(c)) continue;
    best = Math.max(best, max(`SELECT MAX(${c}) m FROM ${t} WHERE ${c} <= ?`, own + REF_SLACK));
  }
  for (const [t, col] of spec.json ?? []) {
    if (!NAME.test(t) || !NAME.test(col)) continue;
    best = Math.max(best, max(`SELECT MAX(CAST(j.value AS INTEGER)) m FROM ${t}, json_each(${t}.${col}) j WHERE json_valid(${t}.${col}) AND CAST(j.value AS INTEGER) <= ?`, own + REF_SLACK));
  }
  return best;
}

/* The id for the next row of `table`: one past the highest ever issued (and past the table's highest now). */
export function nextId(sql: Sql, table: string): number {
  let s = started.get(sql);
  if (!s) {
    sql.exec('CREATE TABLE IF NOT EXISTS id_seq (tbl TEXT PRIMARY KEY, seq INTEGER NOT NULL)');
    started.set(sql, (s = new Set()));
  }
  if (!s.has(table)) {
    if (!sql.get('SELECT 1 FROM id_seq WHERE tbl = ?', table)) sql.run('INSERT OR IGNORE INTO id_seq (tbl, seq) VALUES (?, ?)', table, highestIssued(sql, table));
    s.add(table);
  }
  const bump = () => sql.get<{ seq: number }>(`UPDATE id_seq SET seq = MAX(seq, COALESCE((SELECT MAX(id) FROM ${table}), 0)) + 1 WHERE tbl = ? RETURNING seq`, table)?.seq;
  let seq: number | undefined;
  try {
    seq = bump();
  } catch {
    /* (id_seq itself made in a transaction that rolled back: db.ts atomic) */
  }
  if (seq !== undefined) return seq;
  /* the row (or the table) went with a rolled-back transaction while this cache kept it: start it again */
  sql.exec('CREATE TABLE IF NOT EXISTS id_seq (tbl TEXT PRIMARY KEY, seq INTEGER NOT NULL)');
  sql.run('INSERT OR IGNORE INTO id_seq (tbl, seq) VALUES (?, ?)', table, highestIssued(sql, table));
  return bump()!;
}
/* every game's kept replay (replaysAll.ts): the accounts in each, the games a player kept, and the chat files still
   to drop a deleted account's lines (kept by deletion until done: privacy.ts ERASE_KEEP). On their own lines. */
NEVER_REUSED.users.refs = [
  ...(NEVER_REUSED.users.refs ?? []),
  'replay_people.user_id',
  'replay_keeps.user_id',
  'replay_scrub.user_id',
];
/* chats with a few friends (friendChats.ts): a dock key and kept chats name a chat, read marks name a line */
NEVER_REUSED.users.refs = [...(NEVER_REUSED.users.refs ?? []), 'fchat_lines.from_id', 'fchat_members.user_id', 'fchat_members.added_by', 'fchats.made_by', 'fchat_hidden.user_id'];
NEVER_REUSED.fchats = { refs: ['fchat_lines.chat_id', 'fchat_members.chat_id', 'fchat_hidden.chat_id'] };
NEVER_REUSED.fchat_lines = { refs: ['fchat_members.joined_id', 'fchat_members.read_id', 'fchats.last_id', 'fchat_hidden.line_id'] };
