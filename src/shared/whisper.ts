/* In-game whispers (Room, chat): /w name message (also /whisper, /msg) to one person in the same game, /r message
   back to whoever last whispered you. Only the two of them get it; never broadcast, recorded or kept for late joiners.

   Names are the in-game display names, matched without case. A name with spaces can be typed in full, quoted
   ("Some Ball") or with escaped spaces (Some\ Ball); otherwise the first word is a name or the start of one, and
   it has to fit only one person. */

/* What to type to whisper someone: their name, quoted when it has a space */
export const whisperPrefix = (name: string) => `/w ${name.includes(' ') ? `"${name}"` : name} `;

