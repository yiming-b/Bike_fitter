from __future__ import annotations

import argparse
import asyncio
import mimetypes
import ssl
import sys
import webbrowser

from aiohttp import web

from . import __version__, assets, certs, server


async def serve(args) -> None:
    ips = [args.lan_ip] if args.lan_ip else certs.lan_addresses()
    bases = [] if args.no_phone else [f"https://{ip}:{args.phone_port}" for ip in ips]
    desk, phone = server.make_apps(assets.ASSETS, bases)
    runners = [web.AppRunner(desk, access_log=None)]
    await runners[0].setup()
    await web.TCPSite(runners[0], "127.0.0.1", args.port).start()
    if bases:
        cert, key = certs.ensure_cert(assets.HOME, ips)
        ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
        ctx.load_cert_chain(cert, key)
        runners.append(web.AppRunner(phone, access_log=None))
        await runners[1].setup()
        await web.TCPSite(runners[1], "0.0.0.0", args.phone_port, ssl_context=ctx).start()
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
    for ext, kind in {".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm"}.items():
        mimetypes.add_type(kind, ext)  # Windows sometimes maps these wrongly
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
