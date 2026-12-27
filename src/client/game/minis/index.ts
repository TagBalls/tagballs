/* Every mini-game's browser part (shared/minis), by game id: drawing, and prediction where the game changes movement. */
import type { GameClient } from '../client';
import type { ClientMode } from '../modes';
import { CORE_CLIENT } from './core';
import { A_CLIENT } from './groupA';
import { B_CLIENT } from './groupB';
import { C_CLIENT } from './groupC';
import { D_CLIENT } from './groupD';
import { F_CLIENT } from './groupF';
import { E_CLIENT } from './groupE';
import { DG_CLIENT } from './dungeon';
import { H_CLIENT } from './groupH';
import { I_CLIENT } from './groupI';
import { L_CLIENT } from './groupL';
import { N_CLIENT } from './builder';
import { KnockClient } from '../modes/knock';
import { KNOCK_MINI } from '../../../shared/knock';

export const MINI_CLIENT: Record<string, (c: GameClient) => ClientMode> = { ...CORE_CLIENT, ...A_CLIENT, ...B_CLIENT, ...C_CLIENT, ...D_CLIENT, ...E_CLIENT, ...F_CLIENT, ...H_CLIENT, ...I_CLIENT, ...L_CLIENT, ...N_CLIENT, [KNOCK_MINI]: (c) => new KnockClient(c), ...DG_CLIENT };
