export class MessageTransportError extends Error {
  constructor(message: string, public readonly statusCode = 409) {
    super(message);
  }
}
