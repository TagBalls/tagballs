/* The rule every chat list sticks by (ui/stickBottom.ts useChatStick), apart so a test can run it without a page. */
/* within this many px of the bottom counts as at the bottom (a fractional scroll, a line still drawing) */
const STICK_PX = 8;
export const atBottom = (scrollHeight: number, scrollTop: number, clientHeight: number) => scrollHeight - scrollTop - clientHeight <= STICK_PX;

