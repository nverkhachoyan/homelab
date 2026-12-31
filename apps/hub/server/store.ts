export interface Store<T> {
  read(): T | undefined;
  write(value: T): void;
}

export function createMemoryStore<T>(value?: T): Store<T> {
  return {
    read: () => value,
    write: (next) => {
      value = next;
    },
  };
}
