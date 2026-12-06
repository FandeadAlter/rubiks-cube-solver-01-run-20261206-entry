# Deep two-phase Rubik's Cube solver

A Kociemba two-phase solver that searches deep for short solutions: it enumerates
phase-1 sequences (into the subgroup <U,D,R2,F2,L2,B2>) at increasing exact depths,
finishes every phase-1 leaf with a phase-2 search pruned by corner/slice and
edge/slice tables, and repeats the search on six views of the cube (three choices
of phase-1 axis, each also inverted), all sharing one best solution. Phase-1
pruning combines twist/slice, flip/slice and twist/flip distance tables, all
generated at startup. Work is budgeted in search nodes, never by the clock, so
two runs write identical bytes.

The cubie model and facelet order follow the competition kit's specification
(Kociemba order U, R, F, D, L, B).

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` for each instance and writes
`/output/<id>/solution.txt` (paths overridable with the environment variables
above, as in the kit starter).

Entered for the make.fun bounty "Build the best Rubik's Cube solver, 6 December 2026":
https://make.fun/bounty/rubiks-cube-solver-01-run-20261206
