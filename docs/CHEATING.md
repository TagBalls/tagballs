# How cheating is stopped

The server decides everything. Your browser sends which keys you hold, and nothing else counts: not where your ball is, not who touched whom, not the score. This has to stay true with all of the code in the open.

- **Positions.** Both the server and your browser run the same rules. The browser only guesses ahead, and the server's answer wins.
- **What you can see.** A changed page can draw anything the server sends it. So the server should not send what you must not know.
- **Joining.** A ticket is signed, is for one person and one game, and runs out.
- **Too much of something.** Messages, sign-in tries, chat, reports and new games are counted for each account and network. The numbers are in `src/server/limits.json`; the ones here are examples, and the running game has others.
- **Runs against the clock.** The keys of a run are sent in and played again by the server. Only its own time counts.
- **Bots.** A bot that plays through the page looks like a person who plays through the page. What helps is that it gains nothing: it has the same keys and the same limits. People can report it, and staff look at the replay.
