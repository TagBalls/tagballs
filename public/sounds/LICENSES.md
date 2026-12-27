# Sound licences

Every recorded sound in `public/sounds` is CC0, public domain, or CC BY (free for any use, commercial included; CC BY
needs the credit line, which is in CREDITS.md). Each licence below was checked on its source page (2026-11-16). The
horns are listed in CREDITS.md.

## Crowd (`crowd/`)

One cheer and one "awww", the same every time, and the
kickoff cheer. Mono MP3, 22.05 kHz, 48 kbit/s (the kickoff 40), levelled to one loudness (the loudest 60 ms) and
faded out; played as they are. Cut from the Freesound previews of each sound (the same recording, the same licence).

| File | Cut from | Licence |
|---|---|---|
| cheer.mp3 | "S12-21 Kids yelling “yeah!”.wav" by craigsmith (0.05 to 1.35 s, lowered 3 semitones at the same speed), https://freesound.org/people/craigsmith/sounds/675108/ | CC0 |
| groan.mp3 | "awww 01.wav" by tim.kahn (0 to 1.65 s), https://freesound.org/people/tim.kahn/sounds/336998/ | CC BY 4.0 |
| kickoff.mp3 | "Cheer 1 short.wav" by jayfrosting (the whole 5 s, the last 1.6 s faded out; 40 kbit/s: a small crowd cheering like at the beginning of a show), https://freesound.org/people/jayfrosting/sounds/333405/ | CC0 |

## Voice (`voice/`)

Mono MP3, 22.05 kHz, 64 kbit/s, cut to the word (10 ms before, 100 ms after) and peak-normalized; the game levels each
line again as it loads. The female set since 2026-11-16 (the male set before it).

| File | Source | Licence |
|---|---|---|
| one.mp3, two.mp3, three.mp3, four.mp3, five.mp3, six.mp3, seven.mp3, eight.mp3, nine.mp3, go.mp3, timeover.mp3, gameover.mp3, youwin.mp3, youlose.mp3, tie.mp3, hurryup.mp3 | Kenney, Voiceover Pack, female voice (1 to 9, go, time_over, game_over, you_win, you_lose, its_a_tie, hurry_up), https://kenney.nl/assets/voiceover-pack | CC0 |
| oneminute.mp3 | Generated 2026-11-16 with Piper TTS 1.8.0 (the program, GPL-3.0; its output is not covered) and the voice en_US-ljspeech-high (https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US/ljspeech/high; trained by Bryce Beattie, https://brycebeattie.com/files/tts/, "License: public domain"; trained on the LJ Speech Dataset, https://keithito.com/LJ-Speech-Dataset/, public domain; the voices repository is MIT), saying "One minute remaining.", cut to the word and peak-normalized like the rest | Public domain |
| overtime.mp3 | Generated 2026-11-20 with Piper TTS 1.8.0 (the program, GPL-3.0; its output is not covered) and the voice en_US-ljspeech-high (https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US/ljspeech/high; trained by Bryce Beattie, https://brycebeattie.com/files/tts/, "License: public domain"; trained on the LJ Speech Dataset, https://keithito.com/LJ-Speech-Dataset/, public domain; the voices repository is MIT), saying "Overtime!" (length scale 0.9), cut to the word, evened by a compressor and levelled to the Kenney lines' loudness (-15.6 LUFS, peak -2.0 dBFS) | Public domain |
| announcer/lines.mp3 (the announcer's 31 parts in one file: the ten phrases, zero to twenty) | Generated 2026-11-24 with Piper TTS 1.8.0 (the program, GPL-3.0; its output is not covered) and the voice en_US-ljspeech-high (https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US/ljspeech/high; model card: dataset LJ Speech, "License: public domain"; the LJ Speech Dataset, https://keithito.com/LJ-Speech-Dataset/: "This dataset is in the public domain in the US ... There are no restrictions on its use."; the voices repository is MIT) | Public domain |

The packs' License.txt: "License (Creative Commons Zero, CC0) http://creativecommons.org/publicdomain/zero/1.0/ You
may use these assets in personal and commercial projects. Credit (Kenney or www.kenney.nl) would be nice but is not
mandatory."

## The licence texts

**CC0 1.0 Universal** (the OpenGameArt files, each page's "License(s)" field reading CC0, and the Freesound crowd files whose licence field reads Creative Commons 0):
https://creativecommons.org/publicdomain/zero/1.0/legalcode. "The person who associated a work with this deed has
dedicated the work to the public domain by waiving all of his or her rights to the work worldwide under copyright law,
including all related and neighboring rights, to the extent allowed by law. You can copy, modify, distribute and
perform the work, even for commercial purposes, all without asking permission."

**Public domain, PD-author via pdsounds.org** (the Wikimedia Commons files; each page carries {{PD-pdsounds.org}} and
{{PD-author}}): "This work has been released into the public domain by its author. This applies worldwide. In some
countries this may not be legally possible; if so: the author grants anyone the right to use this work for any purpose,
without any conditions, unless such conditions are required by law." pdsounds.org required every uploader to release
their recordings into the public domain.

**CC BY 4.0** (tim.kahn's "awww 01.wav"; the Freesound page's licence field reads Attribution 4.0):
https://creativecommons.org/licenses/by/4.0/. "You are free to share and adapt for any purpose, even
commercially, under the following terms: Attribution: you must give appropriate credit, provide a link to the license,
and indicate if changes were made."

Its credit line is in CREDITS.md ("Crowd").
