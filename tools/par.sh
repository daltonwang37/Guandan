#!/bin/bash
# tools/par.sh A B gamesPerShard seed [shards]  -> runs shards in parallel and totals the wins
A=$1; B=$2; N=$3; S=$4; K=${5:-4}
for i in $(seq 0 $((K-1))); do node tools/arena.js $A $B $N $((S+i*N)) & done | tee /dev/stderr | awk '{split($4,a,"-"); w+=a[1]; l+=a[2]; ld+=$9; k++} END {printf "levelDiff/game %.3f  ", ld/k; printf "TOTAL '"$EXTRA"' %s vs %s: %d-%d (%.0f%%)\n", "'$A'", "'$B'", w, l, 100*w/(w+l)}'
