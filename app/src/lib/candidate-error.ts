export class CandidateError extends Error {
  constructor(public status: 400 | 403 | 404 | 409 | 413 | 422 | 429 | 503, message: string) { super(message); }
}
