type Handler<T> = (payload: T) => void;

export class Channel<T> {
  onmessage: Handler<T> | null;

  constructor(handler?: Handler<T>) {
    this.onmessage = handler ?? null;
  }
}
