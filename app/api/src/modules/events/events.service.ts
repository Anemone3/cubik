import { Injectable } from '@nestjs/common';

import type { CubikEvent, StateEvent } from './events.schema';

type Listener = (event: CubikEvent) => void;
type DemandListener = (active: boolean) => void;

/**
 * Where events meet whoever listens to them. It knows nothing about sockets
 * or about what produces an event: one side publishes, the other subscribes.
 */
@Injectable()
export class EventsService {
  private readonly listeners = new Set<Listener>();
  private readonly demandListeners = new Set<DemandListener>();
  /** The last value of each state, for whoever arrives after it was sent. */
  private readonly states = new Map<StateEvent['type'], StateEvent>();

  /**
   * Hands over the states known so far at once, then every event until the
   * returned function is called.
   */
  subscribe(listener: Listener): () => void {
    for (const state of this.states.values()) listener(state);

    this.listeners.add(listener);
    if (this.listeners.size === 1) this.announce(true);

    return () => {
      if (!this.listeners.delete(listener) || this.listeners.size > 0) return;

      // Nobody keeps them fresh from here on, and an old state is worse than none.
      this.states.clear();
      this.announce(false);
    };
  }

  publish(event: CubikEvent): void {
    if ('data' in event) this.states.set(event.type, event);

    for (const listener of this.listeners) listener(event);
  }

  /**
   * Tells whoever produces events when the first listener arrives and when
   * the last one leaves, so nothing is watched for nobody.
   */
  onDemand(listener: DemandListener): void {
    this.demandListeners.add(listener);
  }

  private announce(active: boolean): void {
    for (const listener of this.demandListeners) listener(active);
  }
}
