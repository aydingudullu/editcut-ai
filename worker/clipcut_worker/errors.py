class JobError(Exception):
    """A job failed. `retryable` tells the server whether another try may help."""

    def __init__(self, message: str, retryable: bool = False):
        super().__init__(message)
        self.retryable = retryable


class JobCancelled(Exception):
    """The server no longer wants this job (cancelled or lease lost)."""
