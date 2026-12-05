/** Tiny typed event emitter. A throwing listener never breaks the others. */
export interface Emitter<M extends object> {
  on<K extends keyof M>(event: K, cb: (payload: M[K]) => void): () => void;
  emit<K extends keyof M>(event: K, payload: M[K]): void;
}

export function createEmitter<M extends object>(): Emitter<M> {
  const listeners = new Map<keyof M, Set<(payload: never) => void>>();
  return {
    on(event, cb) {
      let set = listeners.get(event);
      if (!set) listeners.set(event, (set = new Set()));
      set.add(cb as (payload: never) => void);
      return () => {
        set.delete(cb as (payload: never) => void);
      };
    },
    emit(event, payload) {
      for (const cb of [...(listeners.get(event) ?? [])]) {
        try {
          (cb as (p: typeof payload) => void)(payload);
        } catch (err) {
          console.error(`tunnelvision: '${String(event)}' listener threw`, err);
        }
      }
    },
  };
}
