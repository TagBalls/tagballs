/* The settings keys the privacy choices are stored in (shared/privacyChoices.ts has the choices, their values and how
   each is read). A module of its own so the page's settings code (client lib/settings.ts, on every page's first load)
   takes only this list, not the choices. groupsOnProfile: Show my clan, communities and teams on my profile (a switch,
   shared/profileGroups.ts). */
export const CHOICE_STORED_KEYS = ['wallPosts', 'wallSee', 'giftsSee', 'messagesFrom', 'invitesFrom', 'onlineWho', 'receiveGifts', 'showOnline', 'groupsOnProfile'] as const;
