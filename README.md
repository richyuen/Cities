# Blox City

**Build a city one plastic brick at a time.** Lay out streets, zone neighborhoods, run bus lines, and keep the lights on. Get close enough to watch residents walk to a bus stop, or pull back to see the whole city light up at dusk. If things are going a little too well, there's a kaiju tool.

[**Play in your browser**](https://richardyuen.com/Cities/) · [Run locally](#run-locally) · [Architecture](ARCHITECTURE.md)

![A wide in-game view of Brickport’s colorful towers, streets, and coastline](docs/images/brickport.webp)

*Brickport, the prebuilt demo city, captured in-game.*

## Build your first neighborhood

1. **Pick a starting point.** Select **Continue** on a fresh visit to explore Brickport, or choose **New City → Start City** for an empty map. Enter a seed to recreate the same terrain, or enable **Pre-built demo city** to start with streets and zoning already in place.
2. **Give it a street.** Choose **Roads → Street** and drag across a stretch of flat land. Add a connecting street to make a block.
3. **Zone the block.** Use **Zones → Homes** and **Shops** to paint small areas along the street. Add an **Industry** zone nearby for more jobs. Leave some open land for utilities.
4. **Connect the basics.** Place **Utilities → Power** and **Water** near your first blocks, close to the road. Open **Data views** to check coverage, then let the simulation run and watch the lots develop.
5. **Watch what changes.** Use **Inspect** on a building, check traffic and service coverage, and add parks, bus stops, or civic buildings as the city grows. Open the pause menu and choose **Save City** when you're ready to keep it. Saves are stored in the current browser.

### Useful controls

| Input | Action |
| --- | --- |
| **W A S D**, mouse wheel | Pan and zoom |
| **Left drag** with no build tool selected; **right drag** | Pan; orbit |
| **Space**, **1 / 2 / 3** | Pause or resume; choose 1× / 2× / 4× speed |
| **I**, **B**, **V**, **H** | Inspect, bulldoze, data views, hide or show the HUD |
| **Esc** | Close or deselect the active tool; open the pause menu when clear |

## What you can build and manage

- **Roads and transit:** Connect streets, avenues, highways, paths, and one-way routes. Place stops and link them into bus lines.
- **Neighborhoods and services:** Zone homes, shops, and industry; add power, water, parks, schools, hospitals, fire stations, and police.
- **A city in motion:** Watch pedestrians and vehicles, follow the day–night cycle, and use data views for traffic, land value, and service coverage.
- **Disasters:** Test how a neighborhood responds to a fire, tornado, or one of four rotating kaiju.

## Run locally

Use **Node.js 22.12+** (the deployment workflow uses Node 22) and a WebGL-capable desktop browser.

```sh
git clone https://github.com/richyuen/Cities.git
cd Cities
npm ci
npm run dev
```

Open [http://127.0.0.1:5188](http://127.0.0.1:5188). Run `npm run build` for a production build in `dist/`, or `npm run preview` to serve that build locally.

Blox City uses [Three.js](https://threejs.org/) and Vite. See [ARCHITECTURE.md](ARCHITECTURE.md) for the simulation modules, seeded terrain, screenshot tools, and ways to run individual showcases. Third-party asset sources and licenses are listed in the [asset manifest](public/assets/manifest.json).
