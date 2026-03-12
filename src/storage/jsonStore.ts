export class JsonStore<T> {
  private value: T | null = null;
  private readonly load: () => Promise<T>;
  private readonly save: (value: T) => Promise<void>;
  private writeQueue = Promise.resolve();

  constructor(options: { load: () => Promise<T>; save: (value: T) => Promise<void> }) {
    this.load = options.load;
    this.save = options.save;
  }

  async read() {
    if (this.value === null) {
      this.value = await this.load();
    }
    return structuredClone(this.value);
  }

  async mutate<R>(mutator: (draft: T) => Promise<R> | R) {
    const operation = this.writeQueue.then(async () => {
      if (this.value === null) {
        this.value = await this.load();
      }

      const draft = structuredClone(this.value);
      const result = await mutator(draft);
      this.value = draft;
      await this.save(draft);
      return result;
    });

    this.writeQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }
}
