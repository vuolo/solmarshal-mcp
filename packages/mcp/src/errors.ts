export class SolmarshalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class InvalidInputError extends SolmarshalError {}

export class InvalidMintError extends InvalidInputError {}

export class UrlRejectedError extends SolmarshalError {}
