import { packUnlocked } from '../../shared/unlocks';
import { unlockLevelOf } from './me';

type Who = { level: number; unlockAll?: boolean; prestige?: number; plus?: boolean } | null | undefined;

export const packOpenTo = (pack: string, me: Who, owned: Iterable<string> | null | undefined) =>
  packUnlocked(pack, unlockLevelOf(me), owned, !!me?.plus || !!me?.unlockAll);

export const drawnPack = (pack: string, me: Who, owned: Iterable<string> | null | undefined) => (packOpenTo(pack, me, owned) ? pack : 'arcade');
