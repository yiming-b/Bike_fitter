<img src="docs/logo/logo.svg" alt="Bike Fitter logo" width="96">

# Bike Fitter

Fit your bike at home with a phone or webcam. Bike Fitter watches you pedal from
the side, measures your joint angles, and tells you which parts to move, by how
much, and in what order.

It is free, open source, and private: video never leaves your computer.

> **Early version.** The calculations are tested with a simulated rider, but
> accuracy has not yet been checked against a motion-capture system or a
> professional fit. It is not medical advice.

## Start

**Windows:** run `BikeFitter-<version>.msi`, then open Bike Fitter from the Start menu.
Nothing else is needed, and it works offline. The installer is not signed, so
Windows may warn about an unknown publisher.

**Any system, from source:** you need Python 3.10 or newer and Chrome or Edge.

```
pip install .
python -m bikefitter
```

The first run downloads the pose model (about 60 MB). After that it works offline.
Press **Try the demo** to see the whole process without a bike.

## What you need for a real fit

- The bike on a trainer (rear wheel on or off), or on rollers
- A phone or webcam, 3–4 m to the side ([camera guide](docs/camera-setup.md))
- Your crank length and tyre size
- Best: six bright round stickers for your joints

## The steps

1. **Rider** – riding style, height, flexibility, any pain
2. **Bike** – sizes, and how far each part can still move
3. **Camera** – live checks help you place it
4. **Mark the bike** – click the axles, tyre, saddle and bars
5. **Ride** – 40 seconds at a steady effort
6. **Check joints** – drag the dots onto your real joints in five pictures. Do not skip this: the pose model alone can be more than 10° out.
7. **Results** – what to change, then measure again

## Learn more

- [What a good fit looks like](docs/bike-fitting-guide.md), with sources
- [Camera set-up](docs/camera-setup.md)
- [How it works](docs/architecture.md)

## Develop

```
pip install -e ".[dev]"
python -m pytest
npm test
```

To build the Windows installer: `pip install ".[msi]"`, then `python packaging/build_msi.py`.

`npm test` needs Node 22 or newer. The browser test uses installed Chrome.

## Licence

MIT. The pose library and models are from Google MediaPipe (Apache 2.0) and are downloaded separately.
