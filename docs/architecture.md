# How it works

```
phone browser ──video (WebRTC, direct)──► computer browser
      │                                      │  pose model (MediaPipe, on your GPU)
      └──set-up messages──► Python server ◄──┘  bike marks ► stroke ► advice
```

Everything runs on the computer. The server only hands out files and passes the
short messages that let phone and browser find each other.

## Main decisions

**A web app with a small Python server.** Browsers already provide the camera,
GPU inference and phone video, so there is nothing to install on the phone.

**The Windows app is the same program in its own window.** `desktop.py` starts the
server and opens Microsoft Edge in app mode with a separate profile; closing the
window stops the server. The installer adds Python and the pose model.

**The Mac app works the same way**, with Chrome or Edge if installed, otherwise the
normal browser. A Mac browser keeps running after its window closes, so each page
holds a connection open, and the app ends when the last one is gone. macOS starts the
browser, not the app, so camera permission belongs to the browser.

**HTTPS for the phone.** Phone browsers allow the camera only on secure pages, so
the server makes its own certificate. Set-up messages use plain polling because
some phone browsers refuse WebSockets on such certificates.

**Two listeners.** The app answers only on this computer. The network sees just the
phone page, behind a random one-time token.

**Nothing leaves the computer.** The pose library contains a usage-logging
address. The page's security policy blocks all connections to other sites, so
it cannot be reached. The only download is the model, once, checked by SHA-256.

**The pose model is not trusted.** A 2026 study of this model (BlazePose Heavy)
found a 15.5° RMSE for static knee angles, with an error that changes with the angle
([10.2196/102399](https://doi.org/10.2196/102399)). The knee target is only 10° wide. So:

1. After a ride, the app shows five pictures (pedal at the bottom, just before the top, top, front, back). The rider drags each joint into place.
2. Each correction is stored against the crank angle and blended around the whole stroke. A single fixed offset would not work.
3. Limbs cannot change length and some joints hardly move, so small slips of the hand are averaged out across the pictures.
4. Optional coloured stickers replace the model's guess near each joint.
5. Without this check, the assumed error is ±12° and the app gives almost no advice.

This is also the rider's body model: segment lengths come from the corrected
joints, and are checked against height.

**Low frame rate is fine.** Each picture is placed by crank angle, found by
fitting a circle to the ball of the foot. Many strokes together fill the circle.
The circle's radius should equal the crank length, which checks the scale.

## From posture to advice

[`advisor.js`](../bikefitter/web/js/advisor.js) moves a stick figure:

- Saddle moves carry the hip; thigh and lower leg keep their length.
- Riders also move their ankles, so the leg takes only 75% of a height change (a rough reading of published data).
- When the bar moves, back and elbow share the change.
- A search finds the smallest set of moves that brings bad angles into range. Good angles, and misses within the measurement error, are left alone.
- Handlebar moves become a stem length, angle and spacer choice.

Because the model is approximate, saddle height goes in 10 mm stages with a new measurement each time.

## Files

| File | Job |
|---|---|
| `geometry.js`, `bikeframe.js` | Geometry; picture to millimetres |
| `cycle.js` | Frames to one average stroke, and angles |
| `legs.js` | Tells the near leg from the far one: the feet are half a turn apart and turn steadily |
| `targets.js`, `advisor.js` | Ranges; advice |
| `tracker.js` | Follows the bike on rollers |
| `markers.js`, `camera-check.js`, `level.js` | Stickers; live camera checks |
| `sources.js`, `rtc.js`, `pose.js` | Cameras, phone link, pose model |
| `simrider.js` | Simulated rider for the demo and tests |
| `app.js` | The screens |
| `desktop.py`, `packaging/` | Windows app and installer |
| `server.py`, `certs.py`, `assets.py` | Server, certificate, model download |

## Not yet validated

- **No comparison with a motion-capture system or a professional fitter.** The assumed errors (±3° stickers, ±4° checked by hand, ±12° unchecked) are estimates.
- Unit tests use a simulated rider, which shares some of the advice engine's assumptions.

## Test with a synthetic cyclist

`tests/synthetic` draws a solid 3-D cyclist whose true joints are known, films it,
and runs the video through the app with the real pose model.

```
python tests/synthetic/render.py rides
python tests/synthetic/evaluate.py http://localhost:8000 rides 0
```

Results for three figures (different skin, clothes and background; the simulated
user places each joint with about 4 px of error):

| | Pose model alone | After the joint check |
|---|---|---|
| Knee bend at the bottom | 0 to 2° out | up to 3° out |
| Greatest knee bend | 4 to 6° out | under 1° out |
| Hip, back, shoulder, elbow | up to 5° out | up to 2.4° out |
| Knee ahead of pedal | 55 to 62 mm out | up to 15 mm out |

The joint check is as good as the hand doing it. Over many simulated users, 4 px of
hand error left the bottom knee angle about 3° out (RMS), so use the magnifier.
In one of the three runs that was enough to hide a saddle about 15 mm too low.

This is a drawn figure with clean light, no motion blur and no loose clothes.
Real riders will be harder, so the app keeps its more cautious error estimates.

## Ideas for later

- Front view, for knees moving sideways
- Finding wheels and crank automatically
- Learning each rider's own response from successive measurements
- Comparing left and right sides
