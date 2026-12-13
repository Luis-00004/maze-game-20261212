[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/Luis-00004/maze-game-20261212/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/Luis-00004/maze-game-20261212/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

# Neon Circuit

A polarity-routing maze game built for the [make.fun](https://make.fun) "Make the best maze game" bounty.

You are a pulse of current on a glowing printed-circuit board. Route yourself
through the copper traces to the exit core — but the board fights back:
diode gates only let you through when your polarity matches theirs, the core
stays locked until you have collected three capacitor charge cells from the
dead ends, and short-circuit sparks patrol the later boards.

## How to play

1. Move through the maze. Traces you have travelled light up permanently,
   and the circuit map in the sidebar fills in as you explore.
2. **Flip polarity** to pass gates: cyan gates pass a cyan pulse, magenta
   gates pass a magenta pulse. Gates on the solution route alternate, so a
   clean run is mostly about planning *when* to flip.
3. Collect all **3 golden charge cells** hidden in dead ends. Only then does
   the exit core unlock and start to blaze green.
4. Reach the core fast. Beat par time for a three-star rating; every level
   grows the board, adds gates, and (from level 2) sends out patrolling
   short-circuit sparks — touching one costs +5 seconds and bounces you back
   to the last junction.

## Controls

| Input | Action |
| --- | --- |
| `WASD` / arrow keys | Move (hold to keep routing) |
| `SPACE` | Flip polarity (cyan ⇄ magenta) |
| Mouse / touch | Click a neighbouring cell, the FLIP button, or the on-screen D-pad |
| `P` / `Esc` | Pause |
| `R` | Restart level |
| `M` | Mute |
| `Enter` | Start / next level |

## Mechanics in detail

- **Procedural, seeded mazes** — recursive-backtracker generation with a few
  braided loops, deterministic for a given seed + level, and verified fully
  connected (every cell, charge cell, and the exit reachable) in code.
- **Polarity gates** — the signature mechanic. Open gates render as hollow
  diodes in your colour; blocked gates are solid with a white slash.
- **Fog of war** — unseen copper is faint; seen traces glow dimly; travelled
  traces blaze. The minimap mirrors exactly what you have lit.
- **Timed, counted runs** — live timer vs. par, move counter, flip counter,
  zap counter, and a score that rewards charge cells and punishes dawdling.
- **Levels** — bigger boards, more gates, faster/more sparks, tighter pars.
- **Synthesised sound** — WebAudio ticks, flip zaps, pickup chimes, and a win
  arpeggio. No audio files, no external assets, no network requests: vanilla
  JavaScript + canvas only.

Open `game/index.html` in any modern browser to play. Screenshot states are
reproducible via `?shot=start|play|win&seed=7&level=2`.

Built by Luis-00004 for make.fun. MIT licensed — see `LICENSE`.
