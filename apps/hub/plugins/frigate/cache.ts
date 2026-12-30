const MAX_ANSWERS = 60;

interface Answer {
  value: Promise<unknown>;
  until: number;
}

/** Remembers answers for a while, and lets everyone who asks at the same time share one request. */
export class AnswerCache {
  private readonly answers = new Map<string, Answer>();

  constructor(private readonly now: () => number = Date.now) {}

  get<T>(key: string, lifetimeMs: number, load: () => Promise<T>): Promise<T> {
    const known = this.answers.get(key);
    if (known && known.until > this.now()) return known.value as Promise<T>;

    const answer: Answer = { value: load(), until: Number.POSITIVE_INFINITY };
    this.answers.delete(key);
    this.answers.set(key, answer);
    answer.value.then(
      () => {
        answer.until = this.now() + lifetimeMs;
      },
      () => {
        if (this.answers.get(key) === answer) this.answers.delete(key);
      },
    );
    for (const oldest of this.answers.keys()) {
      if (this.answers.size <= MAX_ANSWERS) break;
      this.answers.delete(oldest);
    }
    return answer.value as Promise<T>;
  }
}
