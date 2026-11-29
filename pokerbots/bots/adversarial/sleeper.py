import time
from pokerbots import Bot, Call
class Sleeper(Bot):
    def get_action(self, state):
        time.sleep(5)
        return Call()
