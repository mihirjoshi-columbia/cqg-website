import sys
from pokerbots import Bot, Check
class Garbage(Bot):
    def get_action(self, state):
        sys.__stdout__.write("{not json\n")
        return {"action": "raise", "amount": 10**9}  # not an Action object
