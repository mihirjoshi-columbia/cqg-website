from pokerbots import Bot
class Raises(Bot):
    def get_action(self, state):
        return 1 / 0
