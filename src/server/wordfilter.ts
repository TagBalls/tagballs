/* The word filter for public text that isn't chat: names, titles, bios, walls, comments, notes and signs. A match
 is refused ("That can't be used."). The list itself lives in shared/slurs.ts, so the browser can mask the same words
 in chat when the viewer's "Hide slurs" setting is on; the matching rules (look-alikes, spaced-out letters, whole
 words, so "spice" and "Scunthorpe" pass) are in shared/wordNorm.ts. */
export { blockedText } from '../shared/slurs';
