"""Loop and budget cap.

Kills and resets a run when a deterministic score fails to improve within K
turns. The score is supplied by the caller, never by model prose.
"""

from __future__ import annotations


class BudgetCap:
    def __init__(self, k: int = 3):
        if k < 1:
            raise ValueError("k must be >= 1")
        self.k = k
        self.history: list[float] = []

    def observe(self, score: float) -> None:
        self.history.append(float(score))

    def should_stop(self) -> tuple[bool, str]:
        """Return (stop, reason) using the last K observations."""
        if len(self.history) <= self.k:
            return False, ""
        prior_best = max(self.history[:-self.k])
        window_best = max(self.history[-self.k:])
        if window_best <= prior_best:
            return True, f"no deterministic improvement in {self.k} turns"
        return False, ""

    def reset(self) -> None:
        self.history.clear()
