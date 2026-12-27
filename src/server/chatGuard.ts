
/* noted for staff when someone is auto-muted (host.ts sends it to home base, moderation.ts logs it) */
export interface AutoMuteNote {
  target: { userId: number | null; name: string };
  until: number;
  room: { id: string; code: string | null; private: boolean; map: string };
}

