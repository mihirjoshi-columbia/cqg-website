from pokerbots import Bot, Check, Fold
class Hog(Bot):
    def __init__(self):
        self.junk = []
    def get_action(self, state):
        for _ in range(64):
            self.junk.append(bytearray(64 * 1024 * 1024))
        return Check() if state.can_check else Fold()
