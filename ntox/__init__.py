"""Arkhim (package ``ntox``): deterministic LLM reliability and anti-deception engine.

Copyright 2026 The Arkhim Authors. Licensed under the Apache License, Version 2.0.

The same verification core serves both modes described in the specification:

* offline certification ("Truth Crucible")
* a live runtime wrapper around coding and agentic loops

No LLM is used in the scoring path. Everything is computed from source ASTs,
file hashes, process exit codes, and hidden test oracles.
"""

__version__ = "0.1.0"
