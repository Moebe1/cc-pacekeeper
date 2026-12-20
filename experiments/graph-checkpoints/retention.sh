#!/usr/bin/env bash
# Keyword probe: is each ground-truth fact still present in a final checkpoint text? (crude; QA by a fresh reader is the real test)
f=$1
probe(){ if grep -qiE "$2" "$f"; then printf "1"; else printf "0"; fi; }
printf "%s " "$(basename $(dirname $f))/$(basename $f)"
probe q1 '0\.10\.2' ; probe q1b 'package\.json'
probe q2 'lodash'; probe q3 '\.merge\(\)|zod.{0,10}merge'; probe q4 'lookupRoot'; probe q5 'crash.?log'
probe q6 'auto'; probe q6b '95'; probe q7 'refresh'; probe q8 'keepalive.{0,40}(defer|later|S7)|S7'; probe q8b 'newestSince|B1'
probe q9 'fork'; probe q10 'override-fixtures'; probe q11 'HOME'; probe q12 'flag'; probe q13 'Map|keyed by.{0,10}root'
echo
