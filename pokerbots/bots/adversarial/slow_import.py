import time
time.sleep(30)
from pokerbots import Bot, Check
class Slow(Bot):
    def get_action(self, state):
        return Check()
