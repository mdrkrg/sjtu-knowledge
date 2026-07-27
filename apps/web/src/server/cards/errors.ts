export class CardNotFoundError extends Error {
  constructor() {
    super("Card not found");
    this.name = "CardNotFoundError";
  }
}

export class CardSourceUnavailableError extends Error {
  constructor() {
    super("Card source unavailable");
    this.name = "CardSourceUnavailableError";
  }
}
