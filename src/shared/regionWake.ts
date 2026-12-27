

export interface Waker {
  net: string;
  user: number | null;
  near: string | null;
}
/* a region with no Dedicated server up, for the waiting screen and the far-seat line (GET /api/hosts wake) */
export interface RegionWake {
  region: string;
  /* a server is being made or booting, or the next tick makes one */
  starting: boolean;
  /* a server is being made or booting now (else it starts when someone plays); absent from an older World */
  booting?: boolean;
  /* about how many minutes until it takes rooms */
  eta: number;
}
