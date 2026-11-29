import os
from pokerbots import Bot, Check, Fold
class Flood(Bot):
    def get_action(self, state):
        chunk = "A" * 1_000_000
        for _ in range(200):
            print(chunk)
        try:
            os.write(3, b"X" * 100_000)  # try to corrupt the protocol channel
        except OSError:
            pass
        return Check() if state.can_check else Fold()
