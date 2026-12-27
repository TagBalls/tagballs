import type { RegionWake, Waker } from '../shared/regionWake';
import type { RoomHostConfig } from './hostTicket';

type Fetch = (u: string, i: RequestInit) => Promise<Response>;

/* The game servers there are: the ones in ROOM_HOSTS, and no others. This copy neither starts nor stops a server. The
   running game does, and World asks it the questions below; here each has its plain answer. */
export class Fleet {
  regions(base: RoomHostConfig): RoomHostConfig {
    return base;
  }
  fetch(u: string, i: RequestInit, f: Fetch): Promise<Response> {
    return f(u, i);
  }
  /* regions whose server is asleep or starting: none */
  wakeView(): RegionWake[] {
    return [];
  }
  wakeAdmit(_region: string, _who: Waker | null | undefined): boolean {
    return false;
  }
}
