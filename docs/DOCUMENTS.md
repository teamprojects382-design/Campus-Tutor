# Documents

Private PDF upload and processing use these states:

- `uploading`: signed upload is in progress.
- `pending`: upload is finalized and exactly one processing job is queued.
- `processing`: a resumable extract or embed slice is running.
- `ready`: every chunk exists and has a 768-dimensional embedding.
- `failed`: processing ended with a safe error code and message.

Only the user who owns the study space can read or modify the document and retry a failed document.
