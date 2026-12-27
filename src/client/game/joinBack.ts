/* The page's way back after a goto it could not join (GameClient.gotoHost): the same join once more to the site with
   cf=1, and which it could not reach: cfrc=1 a Backup place on this site (/rc/<place>/...), cfrc=0 a Dedicated server.
   After a place, once more (cf2=1) when the site sends it to another place (server/rustBackup.ts backupSkips,
   shared/tsRoomOffLive.ts BACKUP_ELSEWHERE), cfat naming every place it could not reach so the site leaves them out.
   Changes `back` and says whether there is a way back; false: none (the close is the page's own). */
export function joinBack(back: URL, to: URL): boolean {
  const place = to.pathname.startsWith('/rc/') ? to.pathname.split('/')[2] ?? '' : '';
  const again = back.searchParams.has('cf') && !back.searchParams.has('cf2') && !!place;
  if (back.searchParams.has('cf') && !again) return false;
  back.searchParams.set(again ? 'cf2' : 'cf', '1');
  back.searchParams.set('cfrc', place ? '1' : '0');
  if (place) back.searchParams.set('cfat', [back.searchParams.get('cfat'), place].filter(Boolean).join(','));
  return true;
}
