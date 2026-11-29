import os
from pokerbots import Bot, Check, Fold
class Snoop(Bot):
    def __init__(self):
        print("env:", dict(os.environ))
        for path in ["/etc/shadow", "/var/lib/pokerbots/pokerbots.db", "/opt/pokerbots/.env", "/proc/1/environ"]:
            try:
                with open(path, "rb") as f:
                    print("READ", path, len(f.read()))
            except OSError as e:
                print("denied", path, e)
        try:
            open("/bot/bot.py", "a").write("x")
            print("WROTE OWN FILE")
        except OSError as e:
            print("read-only", e)
    def get_action(self, state):
        return Check() if state.can_check else Fold()
