# Adversarial bots

Hostile submissions used to check the sandbox. Every one of these must only
hurt itself: the engine keeps running and every other bot keeps playing.

Run them against the real sandbox on the event server:

    PB_BACKEND=docker python -m sim --bots 24 --adversarial --minutes 3

`killer.py` and `network.py` are only meaningful under the docker backend;
the local backend is not a security boundary.
