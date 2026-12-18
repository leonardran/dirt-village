# Dirt Village

A free-play construction sandbox that runs in the browser. Hitch up a machine, dig the valley up and put it back again: the dirt really moves, the weather turns, the crews clean the highway and the workshop turns the loads you bank on the pad into a better fleet.

**Play it now:** <https://leonardran.github.io/dirt-village/>

It installs as an app and runs offline once loaded. Everything — code, Three.js, icons, audio — lives in this repository; nothing is fetched from a CDN and there is no build step.

## The site

- **A valley you can rearrange.** A heightfield terrain with a highway, a river, a broken bridge, a quarry, a village, a tip pad and a workshop. Every machine disturbs the ground and the ground remembers: ruts, loose heaps, packed and paved stretches, turned-over dirt and the wet marks of the weather all stay where they were left.
- **Thirteen machines, each with its own trade.** Bulldozer, dump truck, excavator, road roller, motor grader, asphalt truck, forestry mulcher, winch jeep, site crane, cement mixer, wheel loader, articulated hauler and hydraulic breaker. Each one has its own sound, its own haptics and its own way of shoving another machine.
- **Weather that reaches the ground.** Rain darkens and softens the dirt into mud that steals grip and feeds the bucket; steady rain floods the low road at the crossing and drains again in a dry spell. Snow settles white and makes machines slide; heat bakes mud hard and raises dust.
- **A site that answers back.** The dozer's blade bites into the ground and pushes a windrow that spills off its ends; the grader spreads and levels the windrow or smooths ruts into a surface you can drive; the roller packs heaps and fresh asphalt firm; the asphalt truck lays a real strip of road behind it. The excavator's arm digs, carries and dumps; the truck tips its bed onto the pad or into a heap; the loader scoops loose ground into a neighbouring truck's bed; the breaker hammers boulders and wrecks apart; the mulcher grinds trees down; the crane lifts timber and wrecks off the road; and the mixer loads at the depot and pours its barrel out behind.
- **A crew and a tally.** Two site workers walk the road clearing loose piles and shovelling debris; fresh debris keeps appearing out of sight so the road never runs empty. Loads delivered to the pad and wrecks cleared from the road are counted on the site tally and pay for fleet upgrades at the workshop.
- **Screens for the whole job.** The controls menu (O) reaches everything. The site plan (V) maps the valley and lets you pick a machine. The shift log (B) lists the day's work. Missions (T) send a haul road across the valley with a load to run and a score to chase. The workshop (G) upgrades the bucket, blade, bed and drum.
- **Night shift and a saved site.** Daylight sweeps across the sky, headlights light the dirt ahead and the village windows come on after dark. The terrain, the road's work, the pad's heap and where every machine was parked are saved between sessions, so the valley opens where you left it.

## Controls

Every action works from the keyboard and from the on-screen controls on a touch screen.

| Action | Keyboard | Touch / mouse |
| --- | --- | --- |
| Drive / steer | **W A S D** or arrow keys | Drive pad (touch screens) |
| Work the machine (dig, tip, cut, lay, compact…) | **Space** (hold) | Action button (hold) |
| Winch (bulldozer and jeep) | **F** (hold) | Winch button (hold) |
| Switch machine | **1–9**, **0** or **Q** | Machine buttons along the bottom |
| Look around | **J L I K** or drag | Drag |
| Zoom | **−** **+** or scroll | Pinch or scroll |
| Controls menu | **O** | Menu button |
| Site plan | **V** | Controls menu |
| Shift log | **B** | Controls menu |
| Missions | **T** | Mission readout or Controls menu |
| Workshop | **G** | Controls menu |
| Pause | **P** or **Esc** | Controls menu |
| Weather cycle on / off | **C** | Controls menu |
| Day / night cycle on / off | **N** | Controls menu |
| Sound on / off | **M** | Controls menu |
| Reset the site | **R** | Controls menu |

On a machine:

- **Bulldozer** — Space lowers or raises the blade; drive with it down and the blade bites in and pushes a windrow. It also carries the winch.
- **Excavator** — Space digs, lifts and dumps over the side of a truck or onto a heap.
- **Dump truck** — load at the depot bins, reverse onto the pad and press Space to tip the load; the pad's heap grows a step with every load.
- **Road roller** — just drive: the drum packs the loose dirt and fresh asphalt it rolls over, and takes no ruts.
- **Motor grader** — just drive: the long blade levels heaps and windrows and smooths ruts as it crosses them.
- **Asphalt truck** — hold Space to pour a strip of fresh road behind it; roll it afterwards to make it firm.
- **Forestry mulcher** — hold Space to spin the drum and chip trees down.
- **Winch jeep** — the quick runabout; hold F near another machine to reel it in.
- **Site crane** — press Space and the hook takes timber up and sets it down further on.
- **Cement mixer** — press Space at the depot bins to load the drum and again to pour the mix out behind.
- **Wheel loader** — hold Space to scoop loose ground; it tips into the truck parked in front or onto a heap.
- **Articulated hauler** — a heavy hinged hauler with a bigger bed than the dump truck's, built to carry loads across rougher ground.
- **Hydraulic breaker** — hold Space to hammer boulders, blocks and wrecks apart into rubble.

## Running it locally

The game is plain HTML, CSS and ES modules, so it must be served over HTTP (opening `index.html` from Finder will not work). With Python 3:

```sh
python3 -m http.server 8080
```

Then open <http://localhost:8080/>.

On macOS, the bundled **Dirt Village.app** does this for you: double-click it and it serves the project on a local port and opens the game in its own window. FreeMilk's **Run** button uses the same server through `.freemilk/launch.json`.

The same launcher command works from a terminal:

```sh
python3 "Dirt Village.app/Contents/Resources/server.py" . 53929
```

## Installing as an app

When served over HTTPS (or localhost), the browser offers to install Dirt Village as a standalone app. The manifest and service worker let the installed app run offline once it has been opened once. In the launch screen, use the **Install** button when it appears.

## Tech

- **Three.js r185**, vendored in `vendor/three/` and mapped through an import map in `index.html`. No npm, no bundler, no build step.
- Every character, machine and prop is built from geometry in code; the interface is DOM and the bundled Lucide symbol set.
- **Web Audio** engine, hydraulic, impact and weather sound; haptics follow the Taptic Engine's own vocabulary on iOS.
- **IndexedDB** keeps the site between sessions.
- The icon, service worker, web manifest and Mac app bundle ship with the repository.

## Project layout

```
index.html          page shell, import map and offline notice
src/main.js         renderer, camera, boot
src/scenes/         BootScene (start screen) and GameScene (the sandbox)
src/world.js        valley: terrain, road, river, village, pad, workshop, weather
src/machines.js     every machine and worker model
src/scenes/GameScene.js  driving, working, shoving, screens and HUD
src/dirt.js         loose clods thrown up by digging
src/audio.js        the site's sound
src/haptics.js      haptic effects
src/site.js         saving the site between sessions
styles/main.css     page and HUD styling
assets/             icons
vendor/             Three.js and Lucide symbols
```

## License

[MIT](LICENSE) © LeonardRan
