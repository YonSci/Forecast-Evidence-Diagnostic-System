import os
import tempfile

# Keep the decision record the tests build out of the server's runtime folder
# (a record built for a test's fixed date would otherwise be served after a restart).
os.environ.setdefault("DECISION_CACHE_DIR", tempfile.mkdtemp(prefix="decision-test-"))
