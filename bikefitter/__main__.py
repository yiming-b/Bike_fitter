from __future__ import annotations

import argparse
import asyncio
import sys
import webbrowser

from . import __version__, assets, server


async def serve(args) -> None:
    runners = await server.start(assets.ASSETS, args.port, None if args.no_phone else args.phone_port, args.lan_ip)
    url = f"http://localhost:{args.port}"
    print(f"Bike Fitter {__version__} is running at {url}  (Ctrl+C to stop)")
    if not args.no_browser:
        webbrowser.open(url)
    try:
        await asyncio.Event().wait()
    finally:
        for r in runners:
            await r.cleanup()


def main() -> None:
    p = argparse.ArgumentParser(prog="bikefitter", description="Camera-guided bike fitting.")
    p.add_argument("--port", type=int, default=8000)
    p.add_argument("--phone-port", type=int, default=8443)
    p.add_argument("--lan-ip", help="address the phone should use, if the automatic choice is wrong")
    p.add_argument("--no-phone", action="store_true", help="do not listen on the network at all")
    p.add_argument("--no-browser", action="store_true")
    p.add_argument("--download-only", action="store_true", help="fetch the pose model and exit")
    args = p.parse_args()
    try:
        assets.ensure()
    except Exception as e:  # demo mode still works without the model
        print(f"Could not fetch the pose model ({e}). Demo mode will still work.", file=sys.stderr)
        if args.download_only:
            sys.exit(1)
    if args.download_only:
        return
    try:
        asyncio.run(serve(args))
    except KeyboardInterrupt:
        pass
    except OSError as e:
        sys.exit(f"Could not start: {e}. Try another --port or --phone-port.")


if __name__ == "__main__":
    main()
