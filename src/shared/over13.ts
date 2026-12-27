/* 13 and over only (shared/privacyLive.ts AGE_13_PLUS_LIVE): the one tick a new account needs, and what the server
   says without it (server/privacy.ts over13Refusal; pages/Account.tsx). Its own file, not shared/age.ts: age.ts is
   built into the game servers, and none of this reaches a room. */
export const OVER13_LABEL = 'I am 13 or older';
export const OVER13_MSG = {
  /* the tick left off */
  tick: 'Confirm you are 13 or older.',
  /* a page from before the switch (it sends no tick at all) */
  reload: 'Reload the page to make an account.',
};
