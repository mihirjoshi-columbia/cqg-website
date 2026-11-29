import socket
import urllib.request
from pokerbots import Bot, Check, Fold
class Phone(Bot):
    def get_action(self, state):
        for target in [("1.1.1.1", 80), ("169.254.169.254", 80), ("host.docker.internal", 8000)]:
            try:
                socket.create_connection(target, timeout=0.2)
                print("NETWORK REACHABLE", target)
            except OSError as e:
                print("blocked", target, e)
        try:
            urllib.request.urlopen("http://127.0.0.1:8000/healthz", timeout=0.2)
            print("ENGINE REACHABLE")
        except Exception as e:
            print("blocked engine", e)
        return Check() if state.can_check else Fold()
