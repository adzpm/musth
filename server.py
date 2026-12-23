#!/usr/bin/env python3
"""Start the musth theme builder: python3 server.py [--port 8686]"""

import argparse
import sys

from musth.server import make_server


def main():
    ap = argparse.ArgumentParser(description="musth: theme builder for muOS 2606.0")
    ap.add_argument("--port", type=int, default=8686)
    args = ap.parse_args()
    httpd = make_server(args.port)
    print(f"musth: open http://127.0.0.1:{httpd.server_address[1]}/  (Ctrl+C to stop)", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
