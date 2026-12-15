# Phase 6A.2.5E · Massive world stress report

**Keep the default limit at 512 people.** The 1,024-person scenario preserved the world state and survived save, reload and rewind. Its median simulation step reached 47 ms and its median display preparation reached 16 ms. Together these leave little room for rendering and communication during fast playback.

## Simulation

Each run used seed 42, a 2,048 × 2,048 grid and one display update per hour for 800 hours. The reported run used Node 24.24.0 with CPU sampling on Windows. Timings vary with machine load. The checks compare the full world fingerprint with the original build, then verify a save round trip and a replay from hour 600. All three scenarios passed all checks.

| Starting population | Living at 800 | Ordinary step median / p95 | Display median / p95 | Median map patch | Save size |
|---:|---:|---:|---:|---:|---:|
| 100 | 102 | 3.5 / 8.0 ms | 2.4 / 3.7 ms | 156 B | 5.21 MiB |
| 512 | 512 | 16.5 / 24.1 ms | 7.0 / 9.3 ms | 512 B | 6.97 MiB |
| 1,024 | 1,024 | 47.4 / 64.7 ms | 16.4 / 21.4 ms | 884 B | 9.07 MiB |

Citizen decisions accounted for the most CPU samples at 512 and 1,024 people. Structured cloning was the most sampled function at 100. The crowded test starts extra residents at the founding camps. A civilization that grows naturally over centuries may have different costs.

## Rewind checkpoints

The original build at `ed6332b` copied 52 MiB of grid data at each checkpoint. The updated version keeps three snapshots and shares unchanged 16 KiB pages between them. The first checkpoint still captures every page. The table lists the entire simulation step at each checkpoint, in milliseconds.

| People | Before at hours 200 / 400 / 600 / 800 | After at hours 200 / 400 / 600 / 800 | Array buffers after hour 800 |
|---:|---:|---:|---:|
| 100 | 43 / 55 / 47 / 59 | 61 / 16 / 21 / 18 | 128 MiB |
| 512 | 136 / 134 / 142 / 115 | 86 / 34 / 41 / 37 | 133 MiB |
| 1,024 | 229 / 226 / 263 / 256 | 164 / 86 / 101 / 89 | 135 MiB |

The first 100-person checkpoint was slower in this run. Later checkpoints were faster across all three populations. Array buffer measurements include the live grid and other buffers retained by Node after garbage collection. They exclude browser and graphics memory.

## Browser playback

Headless Chrome loaded tick-100 saves in the offline game at 1440 × 900. Each view ran for approximately five seconds at the 8× setting. All six runs advanced with consecutive ticks and no page errors. Other test processes were active during parts of this run, so use these measurements as a load test, not a device-independent speed target.

| People | World median / p95 reply | Street median / p95 reply |
|---:|---:|---:|
| 100 | 11 / 14 ms | 14 / 27 ms |
| 512 | 56 / 103 ms | 44 / 58 ms |
| 1,024 | 112 / 149 ms | 106 / 119 ms |

Reply times include worker processing and message delivery. They exclude the subsequent draw. See the [benchmark instructions](../README.md#massive-stress-tests) to rerun either check.
