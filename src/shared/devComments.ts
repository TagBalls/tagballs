
export interface PostAuthor {
  /* account name: /u/<name> */
  name: string;
  displayName: string | null;
  flair: string | null;
  staff?: 'admin' | 'mod';
  /* the site itself, TagBalls (the official voice: an admin posting as TagBalls, or the forum's welcome): no profile */
  system?: true;
  /* in a forum thread: their shown posts and the Thanks those got (server/forum.ts counters) */
  posts?: number;
  thanks?: number;
  /* in the forums: their ball (shared/avatars.ts avatarOf) as World last described them */
  av?: string;
}

