const VOTE_KICK_MIN_PEOPLE = 3;

/* offered at all: a public game that isn't 1 v 1, with 3 or more people */
export const voteKickOffered = (o: { isPrivate: boolean; teamSize: number; people: number }) => !o.isPrivate && o.teamSize > 1 && o.people >= VOTE_KICK_MIN_PEOPLE;

