#!/bin/zsh
# corpus.sh <room.wasm> <room-native> <out dir> <list of .inp or .game files>: the module against its native twin on the
# golden corpus (server-rs/tools/golden-corpus.sh's inputs). For each chunk of CHUNK (20) games: one `node replay.mjs`
# (one process, the games one after another: it starts nothing), then `room-native <calls> <digests>` per game, the
# call log deleted once checked. JOBS chunks at once (at most 2: each is one node then one room-native at a time).
# Writes <out>/native.tsv (`same <name>` or `DIFF <name> <room-native's line>`) and <out>/wasm.log; prints the totals.
# Each process capped (node 1800 s a chunk, room-native 600 s a game) and killed on its limit.
setopt null_glob
wasm=${1:A} native=${2:A} out=${3:A} list=${4:A}
here=${0:A:h}
CHUNK=${CHUNK:-20}; JOBS=${JOBS:-2}; (( JOBS > 2 )) && JOBS=2
export PATH="$HOME/.nvm/versions/node/v22.23.0/bin:$PATH"
mkdir -p $out/chunks
: > $out/native.tsv; : > $out/wasm.log
split -l $CHUNK $list $out/chunks/c.
# (each child killed with its wrapper on its time limit or a TERM; a TERM or INT to this script stops its whole process
# group: start it in a group of its own, e.g. perl -e 'setpgrp; exec @ARGV' corpus.sh ...)
cap='$SIG{ALRM} = sub { kill "KILL", $p; exit 124 }; $SIG{TERM} = sub { kill "KILL", $p; exit 143 }; alarm shift; $p = fork; if (!$p) { exec @ARGV } waitpid $p, 0; exit $? >> 8'
trap 'trap - TERM INT; kill -KILL 0' TERM INT
one() {
  local c=$1 d=$out/chunks/${1:t}.d
  mkdir -p $d
  REPLAY_PATH_NAMES=1 nice -n 10 perl -e $cap 1800 node $here/replay.mjs $wasm $d $(cat $c) > $d/wasm.log 2>&1
  for g in $(cat $c); do
    n=${${g//[^A-Za-z0-9.-]/_}%.*}
    if [[ ! -s $d/$n.calls ]]; then echo "NOCALLS $n" >> $d/native.tsv; continue; fi
    r=$(nice -n 10 perl -e $cap 600 $native $d/$n.calls $d/$n.digests 2>&1 | tail -1)
    # (room-native: "<calls>: N steps, N of N steps identical, 0 answers differ; ..." when the twin agrees)
    if [[ $r =~ ' ([0-9]+) of ([0-9]+) steps identical, 0 answers differ' && $match[1] == $match[2] ]]; then echo "same $n $match[1]" >> $d/native.tsv; else echo "DIFF $n $r" >> $d/native.tsv; fi
    rm -f $d/$n.calls
  done
}
t0=$SECONDS
# (JOBS chunks, then wait for them all: never more than JOBS node processes)
running=0
for c in $out/chunks/c.*; do
  one $c &
  (( ++running >= JOBS )) && { wait; running=0; }
done
wait
for d in $out/chunks/*.d; do cat $d/native.tsv >> $out/native.tsv; cat $d/wasm.log >> $out/wasm.log; done
echo "wasm against native: $(wc -l < $list | tr -d ' ') games, same $(grep -c '^same ' $out/native.tsv), DIFF $(grep -c '^DIFF ' $out/native.tsv), no call log $(grep -c '^NOCALLS ' $out/native.tsv); wasm stopped $(grep -c 'stopped:' $out/wasm.log); $((SECONDS - t0)) s"
