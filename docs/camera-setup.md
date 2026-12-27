# Setting up the camera

One camera, seeing the rider exactly from the side.

1. **Distance:** 3–4 m. Zoom in rather than moving closer, and do not use the ultra-wide lens.
2. **Height:** lens at about saddle height, level. Change the height, not the tilt.
3. **Square to the bike:** measure from the lens to the front axle and to the rear axle. Make them equal to within 5 cm. This matters most.
4. **Whole rider in view**, with a little space around head and feet. Phone sideways.
5. **Light** on the rider's side, and no window behind them. Good light means less blur at the feet.
6. **Clothes:** close-fitting, and different in colour from the background.
7. **Fix the phone firmly.** If it moves after you mark the bike, mark the bike again.
8. **Level bike:** on a trainer, raise the front wheel so both axles are the same height.

Measure one side, then turn the bike round to measure the other.

## Why square matters most

The angle errors below come from projecting a simulated rider through a virtual
camera (`node tests/js/camera-error.mjs`). They cover camera placement only, not joint-finding errors.

| Camera | kneeBdc | kneeMax | hipClosed | trunk | shoulder | elbow | kneeForward |
|---|---|---|---|---|---|---|---|
| ideal, 3.5 m | -0.2 | -0.1 | 0.7 | 0.6 | -0.2 | -0.4 | -1.1 |
| 2 m away | -0.3 | -0.2 | 1.2 | 1.1 | -0.3 | -0.8 | -2.0 |
| 1.5 m away | -0.4 | -0.3 | 1.6 | 1.5 | -0.4 | -1.1 | -2.7 |
| turned 5° | -0.6 | -0.3 | 1.9 | 2.6 | -1.5 | 0.1 | -8.9 |
| turned 10° | -1.3 | -0.9 | 3.4 | 4.8 | -3.3 | 0.5 | -16.5 |
| turned 15° | -2.3 | -1.8 | 5.4 | 7.3 | -5.6 | 0.9 | -24.0 |
| turned 20° | -3.5 | -3.2 | 7.9 | 10.2 | -8.4 | 1.3 | -31.7 |
| turned -10° | -0.1 | -1.0 | -0.7 | -2.6 | 1.1 | -1.4 | 15.6 |
| lens at 1.4 m, tilted | -0.3 | -0.4 | 0.1 | -0.2 | 0.3 | -0.1 | -1.1 |
| tilted 10° | -0.1 | -0.3 | 1.7 | 1.5 | -2.1 | -0.2 | 1.4 |
| slid 0.5 m along | -0.4 | -0.2 | 1.9 | 1.7 | -2.0 | 0.3 | 0.8 |

Angles are in degrees and `kneeForward` in mm. The knee angle, which sets saddle
height, survives poor placement. Back angle and knee-over-pedal do not: a camera
turned by 10° shifts them by about 5° and 16 mm. The app's own wheel-roundness
check cannot see turns under about 10°, so use a tape measure.

## Which camera?

| Option | How | Notes |
|---|---|---|
| Phone over Wi-Fi | Press **Use a phone**, scan the code | No app to install. Shows a level on the phone. |
| Phone as a USB webcam | Android 14+ has a "Webcam" USB mode; iPhones work with Macs | Choose it under **Use a webcam**. Best when Wi-Fi blocks phones. |
| Webcam | **Use a webcam** | Often too wide or too low in resolution; try it. |
| Recorded video | Film 30–60 s, copy it over, **Open a video** | Use 60 frames a second if you can. Include a few seconds without the rider, or mark the bike from the first picture. |

### If the phone does not connect

- Both devices must be on the same network. **Guest and university Wi-Fi usually block this**: use the phone's hotspot, a home router or USB.
- The certificate warning is expected. This computer made the certificate for itself.
- Windows Firewall may block the phone, often without asking. The app shows a one-time command that allows it, for devices on your own network only. It needs administrator rights.
- On a Mac, look in System Settings: **Network › Firewall** (if on, allow Bike Fitter) and **Privacy & Security › Local Network** (turn on your browser).
- If the phone drops out, open its page again. Your marks are kept, so mark the bike again if the phone moved.
- Turn off any VPN if the page still does not load.
- If the page does not load, pick another address under the code, or start with `--lan-ip`.

## On rollers

The bike wanders, so the app follows 2–3 fixed spots on the frame. Tape small
black-and-white squares where legs and cranks never pass in front, such as the
head tube, the seat stay and the fork. Have a wall or a helper beside you.
Stay upright: side-to-side lean is not corrected.
