"""Reserve an available loopback port before opening the v5 browser window."""
import os
import webbrowser
from werkzeug.serving import make_server
from app import app

def launch():
    preferred = int(os.environ.get("PORT", "5055"))
    try:
        server = make_server("127.0.0.1", preferred, app, threaded=True)
    except (OSError,SystemExit):
        print("Preferred port unavailable. Selecting another local port.")
        server = make_server("127.0.0.1", 0, app, threaded=True)
    url = f"http://127.0.0.1:{server.server_port}/?studio=5"
    print(f"Cutline V5 is ready at {url}", flush=True)
    if os.environ.get("CUTLINE_NO_BROWSER")!="1":
        webbrowser.open_new_tab(url)
    try:
        server.serve_forever()
    finally:
        server.server_close()

if __name__=="__main__":
    launch()
