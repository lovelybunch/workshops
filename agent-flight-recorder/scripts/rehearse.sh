#!/bin/sh
# The whole workshop end to end on the offline mock model, against your
# Coconut space. Safe to run again: the seed and the suite are idempotent;
# each pass adds new run records (they are logs) and new policy versions.
#
#   npm run rehearse
set -e
export REHEARSAL=1

npm run selftest
npm run seed
npm run policy -- v1
npm run instrument
npm run record -- --capture-content
npm run oversight
npm run evals:build
npm run evals:replay
npm run policy -- v2
npm run evals:replay -- --ci
npm run record -- --capture-content
npm run oversight
echo "\nRehearsal complete."
