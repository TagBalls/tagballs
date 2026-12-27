# Sound credits

Every recorded sound here is CC0, public domain or CC BY (credited below). The clips are trimmed, mono and
loudness-matched.

## Horns (`horns/`)

| File | Source | License |
|---|---|---|
| toot.mp3 | Bicycle horn, https://opengameart.org/content/bicycle-horn | CC0 |

## Announcer (`voice/`)

The female set from Kenney's pack since 2026-11-16 (cut to the word); details and the licence text in LICENSES.md.

| Files | Source | License |
|---|---|---|
| The numbers, go, timeover, gameover, youwin, youlose, tie, hurryup | Kenney Voiceover Pack (female voice), https://kenney.nl/assets/voiceover-pack | CC0 |
| oneminute ("One minute remaining") | Piper TTS voice en_US-ljspeech-high by Bryce Beattie, https://brycebeattie.com/files/tts/ (trained on the LJ Speech Dataset, https://keithito.com/LJ-Speech-Dataset/) | Public domain |
| overtime ("Overtime") | Piper TTS voice en_US-ljspeech-high by Bryce Beattie, https://brycebeattie.com/files/tts/ (trained on the LJ Speech Dataset, https://keithito.com/LJ-Speech-Dataset/) | Public domain |

## Crowd (`crowd/`)

Cut and levelled (changes made); licences and times in LICENSES.md.

- cheer (every cap of your team's, the win, watching): "S12-21 Kids yelling “yeah!”.wav" by craigsmith,
  https://freesound.org/people/craigsmith/sounds/675108/ (CC0), lowered 3 semitones at the same speed.
- groan (every cap of the other team's, the loss): "awww 01.wav" by tim.kahn,
  https://freesound.org/people/tim.kahn/sounds/336998/, licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).
- kickoff: "Cheer 1 short.wav" by jayfrosting (a small crowd cheering like at the beginning of a show),
  https://freesound.org/people/jayfrosting/sounds/333405/ (CC0).

CC0: https://creativecommons.org/publicdomain/zero/1.0/

## Synthesized (no file)

Every other sound is made in code with Web Audio as it plays (oscillators, filtered noise, FM), nothing recorded or
copied: `src/client/game/sound.ts` (hits, pops, boosts, the rolling grit, cues) and `src/client/game/sfxMore.ts` (map
pieces, contraptions, abilities), among them the loop-de-loop's held rush (`ride`, 2026-11-17).
